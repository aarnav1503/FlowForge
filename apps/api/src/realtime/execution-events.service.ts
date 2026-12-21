import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import Redis from "ioredis";
import {
  capPersistedOutput,
  EXECUTION_EVENTS_CHANNEL,
  MAX_EVENT_PAYLOAD_BYTES,
  type ExecutionEventEnvelope,
  type ExecutionEventType,
  type ExecutionProgressSummary,
} from "@flowforge/shared";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { PrismaService } from "../prisma/prisma.service";

export interface PublishApiEventInput {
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

export interface ListEventsQuery {
  afterSeq: number;
  limit: number;
  eventType?: ExecutionEventType;
  nodeId?: string;
}

@Injectable()
export class ExecutionEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(ExecutionEventsService.name);
  private readonly publisherClient: Redis;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(API_ENV_TOKEN) env: ApiEnv,
  ) {
    const opts = {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      connectTimeout: 3000,
    };
    this.publisherClient = env.REDIS_URL
      ? new Redis(env.REDIS_URL, opts)
      : new Redis({
          ...opts,
          host: env.REDIS_HOST,
          port: env.REDIS_PORT,
          password: env.REDIS_PASSWORD || undefined,
        });
    this.publisherClient.on("error", (err) => {
      this.logger.warn(`Redis event publisher error: ${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.publisherClient.status !== "end") {
      try {
        await this.publisherClient.quit();
      } catch {
        this.publisherClient.disconnect();
      }
    }
  }

  /**
   * Durably persists an execution event to PostgreSQL FIRST, then publishes
   * to Redis Pub/Sub (`flowforge:events`) and stamps `publishedAt`.
   * Redis failures never break workflow execution or API mutations.
   */
  async publish(input: PublishApiEventInput): Promise<ExecutionEventEnvelope | null> {
    const capped = capPersistedOutput(input.payload ?? {}, MAX_EVENT_PAYLOAD_BYTES);
    const safePayload =
      capped.value && typeof capped.value === "object" && !Array.isArray(capped.value)
        ? (capped.value as Record<string, unknown>)
        : { value: capped.value };

    let envelope: ExecutionEventEnvelope | null = null;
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

        const updated = await tx.workflowExecution.update({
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
            sequence: updated.lastEventSequence,
            dedupKey: input.dedupKey ?? null,
            payload: safePayload as Prisma.InputJsonValue,
          },
        });
      });

      if (!row) return null;

      envelope = {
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
        return null;
      }
      this.logger.warn(
        `Failed to persist event ${input.eventType} for ${input.executionId}: ${
          err instanceof Error ? err.message : "unknown"
        }`,
      );
      return null;
    }

    if (envelope) {
      try {
        if (this.publisherClient.status === "wait") {
          await this.publisherClient.connect();
        }
        await this.publisherClient.publish(EXECUTION_EVENTS_CHANNEL, JSON.stringify(envelope));
        await this.prisma.executionEvent.update({
          where: { id: envelope.id },
          data: { publishedAt: new Date() },
        });
      } catch (err) {
        this.logger.warn(
          `Failed to publish event ${envelope.id} to Redis (recoverable via replay): ${
            err instanceof Error ? err.message : "unknown"
          }`,
        );
      }
    }

    return envelope;
  }

  async listEvents(
    workspaceId: string,
    executionId: string,
    query: ListEventsQuery,
  ): Promise<{ items: ExecutionEventEnvelope[]; pageInfo: { hasMore: boolean; lastSequence: number } }> {
    const execution = await this.prisma.workflowExecution.findFirst({
      where: { id: executionId, workspaceId },
      select: { id: true },
    });
    if (!execution) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "EXECUTION_NOT_FOUND",
        "Execution not found.",
      );
    }

    const rows = await this.prisma.executionEvent.findMany({
      where: {
        executionId,
        workspaceId,
        sequence: { gt: query.afterSeq },
        ...(query.eventType ? { eventType: query.eventType } : {}),
        ...(query.nodeId ? { nodeId: query.nodeId } : {}),
      },
      take: query.limit + 1,
      orderBy: [{ sequence: "asc" }],
    });

    const hasMore = rows.length > query.limit;
    const sliced = hasMore ? rows.slice(0, query.limit) : rows;
    const items: ExecutionEventEnvelope[] = sliced.map((row) => ({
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
    }));

    const lastSequence = items[items.length - 1]?.sequence ?? query.afterSeq;
    return {
      items,
      pageInfo: { hasMore, lastSequence },
    };
  }

  /**
   * Computes exact execution node progress from immutable workflow graph + latest node attempts.
   * Deliberately avoids fabricating misleading percentage estimates for branching DAGs.
   */
  async getProgress(workspaceId: string, executionId: string): Promise<ExecutionProgressSummary> {
    const execution = await this.prisma.workflowExecution.findFirst({
      where: { id: executionId, workspaceId },
      include: {
        workflowVersion: { select: { graphJson: true } },
        nodeExecutions: {
          orderBy: [{ attempt: "asc" }],
          select: { nodeId: true, status: true, attempt: true },
        },
      },
    });
    if (!execution) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "EXECUTION_NOT_FOUND",
        "Execution not found.",
      );
    }

    const graph = execution.workflowVersion.graphJson as { nodes?: Array<{ id: string }> };
    const graphNodeIds = Array.isArray(graph?.nodes) ? graph.nodes.map((n) => n.id) : [];

    const latestByNode = new Map<string, string>();
    for (const row of execution.nodeExecutions) {
      latestByNode.set(row.nodeId, row.status);
    }

    const counts = {
      completedNodes: 0,
      failedNodes: 0,
      skippedNodes: 0,
      waitingNodes: 0,
      runningNodes: 0,
      pendingNodes: 0,
      cancelledNodes: 0,
    };

    const allIds = new Set([...graphNodeIds, ...latestByNode.keys()]);
    for (const nodeId of allIds) {
      const status = latestByNode.get(nodeId) ?? "PENDING";
      switch (status) {
        case "COMPLETED":
          counts.completedNodes += 1;
          break;
        case "FAILED":
          counts.failedNodes += 1;
          break;
        case "SKIPPED":
          counts.skippedNodes += 1;
          break;
        case "WAITING":
          counts.waitingNodes += 1;
          break;
        case "RUNNING":
          counts.runningNodes += 1;
          break;
        case "CANCELLED":
          counts.cancelledNodes += 1;
          break;
        default:
          counts.pendingNodes += 1;
          break;
      }
    }

    return {
      executionId: execution.id,
      status: execution.status,
      totalNodes: allIds.size,
      ...counts,
      updatedAt: (execution.finishedAt ?? execution.startedAt ?? execution.queuedAt).toISOString(),
    };
  }
}
