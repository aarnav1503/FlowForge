import { Prisma, type PrismaClient } from "@prisma/client";
import {
  capPersistedOutput,
  EXECUTION_EVENTS_CHANNEL,
  MAX_EVENT_PAYLOAD_BYTES,
  type ExecutionEventEnvelope,
  type ExecutionEventType,
} from "@flowforge/shared";

export interface PublishExecutionEventInput {
  executionId: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string;
  nodeExecutionId?: string | null;
  nodeId?: string | null;
  eventType: ExecutionEventType;
  dedupKey?: string | null;
  payload?: Record<string, unknown>;
}

export interface EventPublisherOptions {
  prisma: PrismaClient;
  publishToBus?: (channel: string, message: string) => Promise<void>;
}

/**
 * Persists execution lifecycle events durably to PostgreSQL (`execution_events`)
 * first, then publishes to Redis Pub/Sub (`flowforge:events`) and stamps `published_at`.
 *
 * Reliability guarantee: Redis publication failures never fail or duplicate workflow execution.
 */
export class ExecutionEventPublisher {
  private readonly prisma: PrismaClient;
  private readonly publishToBus?: (channel: string, message: string) => Promise<void>;

  constructor(options: EventPublisherOptions) {
    this.prisma = options.prisma;
    this.publishToBus = options.publishToBus;
  }

  async publish(input: PublishExecutionEventInput): Promise<ExecutionEventEnvelope | null> {
    const capped = capPersistedOutput(input.payload ?? {}, MAX_EVENT_PAYLOAD_BYTES);
    const safePayload =
      capped.value && typeof capped.value === "object" && !Array.isArray(capped.value)
        ? (capped.value as Record<string, unknown>)
        : { value: capped.value };

    let created: ExecutionEventEnvelope | null = null;

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        if (input.dedupKey) {
          const existing = await tx.executionEvent.findUnique({
            where: {
              executionId_dedupKey: {
                executionId: input.executionId,
                dedupKey: input.dedupKey,
              },
            },
          });
          if (existing) return null;
        }

        const updatedExec = await tx.workflowExecution.update({
          where: { id: input.executionId },
          data: { lastEventSequence: { increment: 1 } },
          select: { lastEventSequence: true },
        });

        return tx.executionEvent.create({
          data: {
            executionId: input.executionId,
            workspaceId: input.workspaceId,
            workflowId: input.workflowId,
            workflowVersionId: input.workflowVersionId,
            nodeExecutionId: input.nodeExecutionId ?? null,
            nodeId: input.nodeId ?? null,
            eventType: input.eventType,
            sequence: updatedExec.lastEventSequence,
            dedupKey: input.dedupKey ?? null,
            payload: safePayload as Prisma.InputJsonValue,
          },
        });
      });

      if (!row) return null;

      created = {
        id: row.id,
        executionId: row.executionId,
        workflowId: row.workflowId,
        workflowVersionId: row.workflowVersionId,
        workspaceId: row.workspaceId,
        nodeExecutionId: row.nodeExecutionId,
        nodeId: row.nodeId,
        eventType: row.eventType,
        sequence: row.sequence,
        timestamp: row.timestamp.toISOString(),
        payload: safePayload,
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        // Duplicate dedupKey raced — safely ignore.
        return null;
      }
      console.warn(
        `[event-publisher] Failed to persist event ${input.eventType} for ${input.executionId}: ${
          err instanceof Error ? err.message : "unknown"
        }`,
      );
      return null;
    }

    if (this.publishToBus && created) {
      try {
        await this.publishToBus(EXECUTION_EVENTS_CHANNEL, JSON.stringify(created));
        await this.prisma.executionEvent.update({
          where: { id: created.id },
          data: { publishedAt: new Date() },
        });
      } catch (err) {
        // Non-fatal: event remains durably persisted in PostgreSQL with publishedAt = null
        // and is recoverable via cursor replay.
        console.warn(
          `[event-publisher] Failed to publish event ${created.id} to Redis: ${
            err instanceof Error ? err.message : "unknown"
          }`,
        );
      }
    }

    return created;
  }

  /**
   * Bounded recovery sweep for events persisted to PostgreSQL while Redis Pub/Sub
   * was transiently unavailable (`publishedAt IS NULL`).
   * Keeps PostgreSQL as the single durable source of truth without a second event store.
   */
  async republishUnpublished(options?: {
    limit?: number;
    minAgeMs?: number;
    nowMs?: number;
  }): Promise<{ attempted: number; published: number }> {
    if (!this.publishToBus) {
      return { attempted: 0, published: 0 };
    }
    const limit = Math.min(Math.max(1, options?.limit ?? 50), 200);
    const minAgeMs = Math.max(0, options?.minAgeMs ?? 2_000);
    const cutoff = new Date((options?.nowMs ?? Date.now()) - minAgeMs);

    let pending;
    try {
      pending = await this.prisma.executionEvent.findMany({
        where: {
          publishedAt: null,
          timestamp: { lte: cutoff },
        },
        orderBy: [{ timestamp: "asc" }, { sequence: "asc" }],
        take: limit,
      });
    } catch (err) {
      console.warn(
        `[event-publisher] Failed to query unpublished events: ${
          err instanceof Error ? err.message : "unknown"
        }`,
      );
      return { attempted: 0, published: 0 };
    }

    let published = 0;
    for (const row of pending) {
      const envelope: ExecutionEventEnvelope = {
        id: row.id,
        executionId: row.executionId,
        workflowId: row.workflowId,
        workflowVersionId: row.workflowVersionId,
        workspaceId: row.workspaceId,
        nodeExecutionId: row.nodeExecutionId,
        nodeId: row.nodeId,
        eventType: row.eventType,
        sequence: row.sequence,
        timestamp: row.timestamp.toISOString(),
        payload: (row.payload ?? {}) as Record<string, unknown>,
      };
      try {
        await this.publishToBus(EXECUTION_EVENTS_CHANNEL, JSON.stringify(envelope));
        await this.prisma.executionEvent.updateMany({
          where: { id: row.id, publishedAt: null },
          data: { publishedAt: new Date() },
        });
        published += 1;
      } catch (err) {
        console.warn(
          `[event-publisher] Republish failed for event ${row.id}: ${
            err instanceof Error ? err.message : "unknown"
          }`,
        );
        break; // Avoid hammering Redis while it is still unavailable.
      }
    }

    return { attempted: pending.length, published };
  }
}
