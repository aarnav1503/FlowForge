import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { EXECUTION_EVENTS_CHANNEL } from "@flowforge/shared";
import { ExecutionEventPublisher } from "./event-publisher.js";

function createMockPrisma(options?: { existingByDedup?: boolean; throwP2002?: boolean }) {
  let seq = 0;
  const rows: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];

  const tx = {
    executionEvent: {
      findUnique: vi.fn(async () => (options?.existingByDedup ? { id: "evt-existing" } : null)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (options?.throwP2002) {
          throw new Prisma.PrismaClientKnownRequestError("Unique violation", {
            code: "P2002",
            clientVersion: "6.19.3",
          });
        }
        const row = {
          id: `evt-${rows.length + 1}`,
          ...data,
          timestamp: new Date("2026-12-21T15:00:00.000Z"),
        };
        rows.push(row);
        return row;
      }),
    },
    workflowExecution: {
      update: vi.fn(async () => {
        seq += 1;
        return { lastEventSequence: seq };
      }),
    },
  };

  const prisma = {
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    executionEvent: {
      update: vi.fn(async (args: Record<string, unknown>) => {
        updates.push(args);
        return args;
      }),
    },
  } as unknown as PrismaClient;

  return { prisma, tx, rows, updates };
}

describe("ExecutionEventPublisher", () => {
  it("persists redacted event with monotonic sequence, publishes to Redis, and stamps publishedAt", async () => {
    const { prisma, rows, updates } = createMockPrisma();
    const publishToBus = vi.fn(async () => undefined);
    const publisher = new ExecutionEventPublisher({ prisma, publishToBus });

    const envelope = await publisher.publish({
      executionId: "exec-1",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      eventType: "NODE_COMPLETED",
      nodeId: "http_1",
      dedupKey: "node:http_1:completed:1",
      payload: {
        status: 200,
        authorization: "Bearer super-secret-token",
        nested: { apiKey: "sk-live-secret", ok: true },
      },
    });

    expect(envelope).not.toBeNull();
    expect(envelope?.sequence).toBe(1);
    expect(envelope?.payload).toMatchObject({
      status: 200,
      authorization: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", ok: true },
    });
    expect(rows).toHaveLength(1);
    expect(publishToBus).toHaveBeenCalledTimes(1);
    expect(publishToBus).toHaveBeenCalledWith(EXECUTION_EVENTS_CHANNEL, expect.any(String));
    expect(updates).toHaveLength(1);
  });

  it("ignores duplicate dedupKey without incrementing sequence or publishing", async () => {
    const { prisma, tx } = createMockPrisma({ existingByDedup: true });
    const publishToBus = vi.fn(async () => undefined);
    const publisher = new ExecutionEventPublisher({ prisma, publishToBus });

    const result = await publisher.publish({
      executionId: "exec-1",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      eventType: "EXECUTION_STARTED",
      dedupKey: "exec:started",
    });

    expect(result).toBeNull();
    expect(tx.workflowExecution.update).not.toHaveBeenCalled();
    expect(tx.executionEvent.create).not.toHaveBeenCalled();
    expect(publishToBus).not.toHaveBeenCalled();
  });

  it("swallows concurrent P2002 duplicate errors cleanly", async () => {
    const { prisma } = createMockPrisma({ throwP2002: true });
    const publishToBus = vi.fn(async () => undefined);
    const publisher = new ExecutionEventPublisher({ prisma, publishToBus });

    const result = await publisher.publish({
      executionId: "exec-1",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      eventType: "EXECUTION_STARTED",
      dedupKey: "exec:started",
    });

    expect(result).toBeNull();
    expect(publishToBus).not.toHaveBeenCalled();
  });

  it("returns persisted envelope even if Redis publication fails (non-fatal)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { prisma, updates } = createMockPrisma();
    const publishToBus = vi.fn(async () => {
      throw new Error("Redis connection lost");
    });
    const publisher = new ExecutionEventPublisher({ prisma, publishToBus });

    const envelope = await publisher.publish({
      executionId: "exec-1",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      eventType: "EXECUTION_COMPLETED",
    });

    expect(envelope).not.toBeNull();
    expect(envelope?.id).toBe("evt-1");
    expect(updates).toHaveLength(0); // publishedAt stays null for recovery tracking
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("caps oversized event payloads cleanly", async () => {
    const { prisma } = createMockPrisma();
    const publisher = new ExecutionEventPublisher({ prisma });

    const envelope = await publisher.publish({
      executionId: "exec-1",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      eventType: "NODE_COMPLETED",
      payload: { huge: "x".repeat(40_000) },
    });

    expect(envelope).not.toBeNull();
    expect(envelope?.payload).toMatchObject({ _truncated: true });
  });

  it("republishes persisted unpublished events and stamps publishedAt once Redis recovers", async () => {
    const pendingRows = [
      {
        id: "evt-10",
        executionId: "exec-1",
        workflowId: "wf-1",
        workflowVersionId: "ver-1",
        workspaceId: "ws-1",
        nodeExecutionId: null,
        nodeId: null,
        eventType: "EXECUTION_STARTED" as const,
        sequence: 3,
        timestamp: new Date("2026-12-21T15:00:00.000Z"),
        payload: { workerId: "w-1" },
      },
      {
        id: "evt-11",
        executionId: "exec-1",
        workflowId: "wf-1",
        workflowVersionId: "ver-1",
        workspaceId: "ws-1",
        nodeExecutionId: null,
        nodeId: "n_1",
        eventType: "NODE_COMPLETED" as const,
        sequence: 4,
        timestamp: new Date("2026-12-21T15:00:01.000Z"),
        payload: { ok: true },
      },
    ];
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = {
      executionEvent: {
        findMany: vi.fn(async () => pendingRows),
        updateMany,
      },
    } as unknown as PrismaClient;

    const publishedMessages: string[] = [];
    const publisher = new ExecutionEventPublisher({
      prisma,
      publishToBus: async (_channel, msg) => {
        publishedMessages.push(msg);
      },
    });

    const result = await publisher.republishUnpublished({ limit: 10, minAgeMs: 1000 });
    expect(result).toEqual({ attempted: 2, published: 2 });
    expect(publishedMessages).toHaveLength(2);
    expect(updateMany).toHaveBeenCalledTimes(2);
  });

  it("stops republish sweep cleanly when Redis is still failing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pendingRows = [
      {
        id: "evt-20",
        executionId: "exec-1",
        workflowId: "wf-1",
        workflowVersionId: "ver-1",
        workspaceId: "ws-1",
        nodeExecutionId: null,
        nodeId: null,
        eventType: "EXECUTION_STARTED" as const,
        sequence: 1,
        timestamp: new Date("2026-12-21T15:00:00.000Z"),
        payload: {},
      },
      {
        id: "evt-21",
        executionId: "exec-1",
        workflowId: "wf-1",
        workflowVersionId: "ver-1",
        workspaceId: "ws-1",
        nodeExecutionId: null,
        nodeId: null,
        eventType: "EXECUTION_COMPLETED" as const,
        sequence: 2,
        timestamp: new Date("2026-12-21T15:00:01.000Z"),
        payload: {},
      },
    ];
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = {
      executionEvent: {
        findMany: vi.fn(async () => pendingRows),
        updateMany,
      },
    } as unknown as PrismaClient;

    const publishToBus = vi.fn(async () => {
      throw new Error("still down");
    });
    const publisher = new ExecutionEventPublisher({ prisma, publishToBus });
    const result = await publisher.republishUnpublished({ limit: 10, minAgeMs: 0 });
    expect(result).toEqual({ attempted: 2, published: 0 });
    expect(publishToBus).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
