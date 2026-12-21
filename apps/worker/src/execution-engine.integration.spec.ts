import { randomUUID } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { createCoreRuntimeRegistry } from "@flowforge/node-sdk/runtime";
import type { ExecutionResumeJobPayload } from "@flowforge/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DagExecutionEngine } from "./execution-engine.js";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

describe("Phase 4 DagExecutionEngine (Worker Integration vs PostgreSQL)", () => {
  let prisma: PrismaClient;
  let engine: DagExecutionEngine;

  const runId = randomUUID().slice(0, 8);
  let userId = "";
  let workspaceId = "";

  const scheduledResumes: Array<{ payload: ExecutionResumeJobPayload; delayMs: number }> = [];
  let httpCallCount = 0;
  let failHttpTimes = 0;
  let largeHttpBody = false;

  beforeAll(async () => {
    prisma = new PrismaClient();

    const runtimeRegistry = createCoreRuntimeRegistry({
      httpClientOptions: {
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        transport: async (args) => {
          httpCallCount += 1;
          if (failHttpTimes > 0) {
            failHttpTimes -= 1;
            return {
              status: 503,
              statusText: "Service Unavailable",
              headers: { "content-type": "text/plain" } as Record<string, string>,
              body: Buffer.from("temporary outage"),
            };
          }
          return {
            status: 200,
            statusText: "OK",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer should-be-redacted",
            } as Record<string, string>,
            body: Buffer.from(
              JSON.stringify(
                largeHttpBody
                  ? { blob: "a".repeat(75 * 1024) }
                  : { ok: true, method: args.method, url: args.parsedUrl.toString() },
              ),
            ),
          };
        },
      },
    });

    engine = new DagExecutionEngine({
      prisma,
      workerId: "test-worker-1",
      maxNodeConcurrency: 4,
      runtimeRegistry,
      scheduleResume: async (payload, delayMs) => {
        scheduledResumes.push({ payload, delayMs });
        return `resume-test-${payload.executionId}`;
      },
    });

    const user = await prisma.user.create({
      data: {
        email: `worker-exec-${runId}@flowforge.test`,
        passwordHash: "$argon2id$placeholder-not-used",
        displayName: "Worker Tester",
      },
    });
    const workspace = await prisma.workspace.create({
      data: {
        name: "Worker Test Workspace",
        slug: `worker-test-${runId}`,
        isPersonal: true,
      },
    });
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: user.id, role: "OWNER" },
    });

    userId = user.id;
    workspaceId = workspace.id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.executionLog.deleteMany({ where: { execution: { workspaceId } } });
      await prisma.nodeExecution.deleteMany({ where: { execution: { workspaceId } } });
      await prisma.workflowExecution.deleteMany({ where: { workspaceId } });
      await prisma.workflow.updateMany({ where: { workspaceId }, data: { activeVersionId: null } });
      await prisma.workflowVersion.deleteMany({ where: { workflow: { workspaceId } } });
      await prisma.workflow.deleteMany({ where: { workspaceId } });
      await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  async function createQueuedExecution(
    graph: unknown,
    triggerPayload: Record<string, unknown> = {},
    name = "Worker Test Workflow",
  ) {
    const wf = await prisma.workflow.create({
      data: {
        workspaceId,
        createdById: userId,
        name,
        draftGraph: graph as object,
        latestVersionNumber: 1,
      },
    });
    const ver = await prisma.workflowVersion.create({
      data: {
        workflowId: wf.id,
        versionNumber: 1,
        source: "AUTO_SNAPSHOT_ON_EXECUTE",
        snapshotName: name,
        graphJson: graph as object,
        graphHash: "0".repeat(64),
        schemaVersion: "1.0",
        createdById: userId,
      },
    });
    const exec = await prisma.workflowExecution.create({
      data: {
        workspaceId,
        workflowId: wf.id,
        workflowVersionId: ver.id,
        triggerType: "MANUAL",
        status: "QUEUED",
        triggerPayload: triggerPayload as object,
        triggeredById: userId,
        correlationId: randomUUID(),
      },
    });
    return { wf, ver, exec };
  }

  it("executes conditional branch -> inactive skip -> ANY_ACTIVE merge and guards duplicate delivery", async () => {
    const graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "c_1",
          type: "condition",
          version: 1,
          position: { x: 200, y: 0 },
          config: {
            combinator: "and",
            rules: [{ left: "{{trigger.body.total}}", operator: "gt", right: 5000 }],
          },
        },
        {
          id: "tx_high",
          type: "transform",
          version: 1,
          position: { x: 400, y: -100 },
          config: {
            mode: "replace",
            mappings: [{ targetKey: "tier", valueType: "literal", value: "high" }],
          },
        },
        {
          id: "tx_low",
          type: "transform",
          version: 1,
          position: { x: 400, y: 100 },
          config: {
            mode: "replace",
            mappings: [{ targetKey: "tier", valueType: "literal", value: "low" }],
          },
        },
        {
          id: "m_1",
          type: "merge",
          version: 1,
          position: { x: 600, y: 0 },
          config: { joinPolicy: "ANY_ACTIVE", outputMode: "shallow_merge" },
        },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "c_1", targetHandle: "input" },
        { id: "e2", source: "c_1", sourceHandle: "true", target: "tx_high", targetHandle: "input" },
        { id: "e3", source: "c_1", sourceHandle: "false", target: "tx_low", targetHandle: "input" },
        { id: "e4", source: "tx_high", sourceHandle: "output", target: "m_1", targetHandle: "input_a" },
        { id: "e5", source: "tx_low", sourceHandle: "output", target: "m_1", targetHandle: "input_b" },
      ],
    };

    const { exec } = await createQueuedExecution(graph, { total: 7500 });
    const payload = {
      executionId: exec.id,
      workflowId: exec.workflowId,
      workflowVersionId: exec.workflowVersionId,
      workspaceId: exec.workspaceId,
      correlationId: exec.correlationId,
      triggerType: "MANUAL" as const,
    };

    const result = await engine.execute(payload);
    expect(result.status).toBe("COMPLETED");

    const nodes = await prisma.nodeExecution.findMany({ where: { executionId: exec.id } });
    const byNode = new Map(nodes.map((n) => [n.nodeId, n]));
    expect(byNode.get("tx_high")?.status).toBe("COMPLETED");
    expect(byNode.get("tx_low")?.status).toBe("SKIPPED");
    expect(byNode.get("tx_low")?.skipReason).toBe("BRANCH_NOT_TAKEN");
    expect(byNode.get("m_1")?.status).toBe("COMPLETED");
    expect(byNode.get("m_1")?.output).toEqual({ tier: "high" });

    // Duplicate delivery MUST be ignored.
    const beforeCount = nodes.length;
    const dup = await engine.execute(payload);
    expect(dup.status).toBe("COMPLETED");
    expect(await prisma.nodeExecution.count({ where: { executionId: exec.id } })).toBe(beforeCount);
  });

  it("handles parallel branches, non-blocking delay continuation, and resume", async () => {
    scheduledResumes.length = 0;
    const graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        { id: "p_a", type: "transform", version: 1, position: { x: 200, y: -60 }, config: { mode: "replace", mappings: [{ targetKey: "a", valueType: "literal", value: 1 }] } },
        { id: "p_b", type: "transform", version: 1, position: { x: 200, y: 60 }, config: { mode: "replace", mappings: [{ targetKey: "b", valueType: "literal", value: 2 }] } },
        { id: "m_p", type: "merge", version: 1, position: { x: 400, y: 0 }, config: { joinPolicy: "ANY_ACTIVE", outputMode: "shallow_merge" } },
        { id: "d_1", type: "delay", version: 1, position: { x: 600, y: 0 }, config: { duration: 1, unit: "seconds" } },
        { id: "tx_after", type: "transform", version: 1, position: { x: 800, y: 0 }, config: { mode: "replace", mappings: [{ targetKey: "mergedA", valueType: "template", value: "{{nodes.m_p.output.a}}" }] } },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "p_a", targetHandle: "input" },
        { id: "e2", source: "t_1", sourceHandle: "output", target: "p_b", targetHandle: "input" },
        { id: "e3", source: "p_a", sourceHandle: "output", target: "m_p", targetHandle: "input_a" },
        { id: "e4", source: "p_b", sourceHandle: "output", target: "m_p", targetHandle: "input_b" },
        { id: "e5", source: "m_p", sourceHandle: "output", target: "d_1", targetHandle: "input" },
        { id: "e6", source: "d_1", sourceHandle: "output", target: "tx_after", targetHandle: "input" },
      ],
    };

    const { exec } = await createQueuedExecution(graph);
    const payload = {
      executionId: exec.id,
      workflowId: exec.workflowId,
      workflowVersionId: exec.workflowVersionId,
      workspaceId: exec.workspaceId,
      correlationId: exec.correlationId,
      triggerType: "MANUAL" as const,
    };

    const first = await engine.execute(payload);
    expect(first.status).toBe("WAITING");
    expect(scheduledResumes).toHaveLength(1);
    expect(scheduledResumes[0]?.delayMs).toBe(1000);

    const resumed = await engine.execute(payload, {
      resumeNodeId: scheduledResumes[0]!.payload.resumeNodeId,
      resumeAttempt: scheduledResumes[0]!.payload.resumeAttempt,
    });
    expect(resumed.status).toBe("COMPLETED");

    const after = await prisma.nodeExecution.findFirstOrThrow({
      where: { executionId: exec.id, nodeId: "tx_after" },
    });
    expect(after.output).toEqual({ mergedA: 1 });
  });

  it("retries idempotent HTTP GET safely and never auto-retries non-idempotent POST", async () => {
    httpCallCount = 0;
    failHttpTimes = 1;

    const getExec = await createQueuedExecution({
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "h_get",
          type: "http_request",
          version: 1,
          position: { x: 200, y: 0 },
          config: { method: "GET", url: "https://api.example.com/data" },
          retryPolicy: { maxAttempts: 2, backoffMs: 100, backoffStrategy: "fixed" },
        },
      ],
      edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "h_get", targetHandle: "input" }],
    });
    const getRes = await engine.execute({
      executionId: getExec.exec.id,
      workflowId: getExec.exec.workflowId,
      workflowVersionId: getExec.exec.workflowVersionId,
      workspaceId: getExec.exec.workspaceId,
      correlationId: getExec.exec.correlationId,
      triggerType: "MANUAL",
    });
    expect(getRes.status).toBe("COMPLETED");
    expect(httpCallCount).toBe(2);

    // POST must NOT auto-retry even when retryPolicy.maxAttempts = 3 without allowUnsafeRetry.
    httpCallCount = 0;
    failHttpTimes = 2;
    const postExec = await createQueuedExecution({
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "h_post",
          type: "http_request",
          version: 1,
          position: { x: 200, y: 0 },
          config: { method: "POST", url: "https://api.example.com/orders", allowUnsafeRetry: false },
          retryPolicy: { maxAttempts: 3, backoffMs: 100, backoffStrategy: "fixed" },
        },
      ],
      edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "h_post", targetHandle: "input" }],
    });
    const postRes = await engine.execute({
      executionId: postExec.exec.id,
      workflowId: postExec.exec.workflowId,
      workflowVersionId: postExec.exec.workflowVersionId,
      workspaceId: postExec.exec.workspaceId,
      correlationId: postExec.exec.correlationId,
      triggerType: "MANUAL",
    });
    expect(postRes.status).toBe("FAILED");
    expect(httpCallCount).toBe(1);
  });

  it("recovers interrupted RUNNING nodes cleanly without blind re-execution and caps 64KB outputs", async () => {
    const { exec } = await createQueuedExecution({
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        { id: "tx_1", type: "transform", version: 1, position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" }],
    });
    await prisma.workflowExecution.update({
      where: { id: exec.id },
      data: { status: "RUNNING", startedAt: new Date() },
    });
    await prisma.nodeExecution.create({
      data: {
        executionId: exec.id,
        nodeId: "tx_1",
        nodeType: "transform",
        nodeVersion: 1,
        attempt: 1,
        status: "RUNNING",
        startedAt: new Date(),
      },
    });
    const recovery = await engine.execute({
      executionId: exec.id,
      workflowId: exec.workflowId,
      workflowVersionId: exec.workflowVersionId,
      workspaceId: exec.workspaceId,
      correlationId: exec.correlationId,
      triggerType: "MANUAL",
    });
    expect(recovery.status).toBe("FAILED");
    expect(recovery.errorCode).toBe("WORKER_INTERRUPTED");

    // 64 KB output capping test (small node config, >64 KB HTTP response body).
    largeHttpBody = true;
    failHttpTimes = 0;
    const hugeExec = await createQueuedExecution({
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "h_huge",
          type: "http_request",
          version: 1,
          position: { x: 200, y: 0 },
          config: { method: "GET", url: "https://api.example.com/large" },
        },
      ],
      edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "h_huge", targetHandle: "input" }],
    });
    const hugeRes = await engine.execute({
      executionId: hugeExec.exec.id,
      workflowId: hugeExec.exec.workflowId,
      workflowVersionId: hugeExec.exec.workflowVersionId,
      workspaceId: hugeExec.exec.workspaceId,
      correlationId: hugeExec.exec.correlationId,
      triggerType: "MANUAL",
    });
    largeHttpBody = false;
    expect(hugeRes.status).toBe("COMPLETED");
    const hugeNode = await prisma.nodeExecution.findFirstOrThrow({
      where: { executionId: hugeExec.exec.id, nodeId: "h_huge" },
    });
    expect(hugeNode.outputTruncated).toBe(true);
  });
});
