import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Queue } from "bullmq";
import Redis from "ioredis";
import {
  executionCancelFlagKey,
  isTerminalExecutionStatus,
  QUEUE_NAMES,
  redactSensitiveValue,
  type ExecutionJobPayload,
  type ExecutionResumeJobPayload,
} from "@flowforge/shared";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { PrismaService } from "../prisma/prisma.service";
import { ExecutionEventsService } from "../realtime/execution-events.service";
import { RedisService } from "../redis/redis.service";
import { WorkflowsService } from "../workflows/workflows.service";
import {
  ExecuteWorkflowDto,
  ListExecutionLogsQueryDto,
  ListExecutionsQueryDto,
} from "./executions.dto";

interface CursorPayload {
  id: string;
  ts: string;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as CursorPayload).id !== "string" ||
      typeof (parsed as CursorPayload).ts !== "string" ||
      Number.isNaN(Date.parse((parsed as CursorPayload).ts))
    ) {
      throw new Error("Invalid cursor");
    }
    return parsed as CursorPayload;
  } catch {
    throw new AppHttpException(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Invalid pagination cursor.");
  }
}

@Injectable()
export class ExecutionsService implements OnModuleDestroy {
  private readonly logger = new Logger(ExecutionsService.name);
  private readonly queueConnection: Redis;
  private readonly executionQueue: Queue<ExecutionJobPayload>;
  private readonly resumeQueue: Queue<ExecutionResumeJobPayload>;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(WorkflowsService) private readonly workflows: WorkflowsService,
    @Inject(ExecutionEventsService) private readonly events: ExecutionEventsService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {
    const opts = {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      connectTimeout: 3000,
    };
    this.queueConnection = env.REDIS_URL
      ? new Redis(env.REDIS_URL, opts)
      : new Redis({
          ...opts,
          host: env.REDIS_HOST,
          port: env.REDIS_PORT,
          password: env.REDIS_PASSWORD || undefined,
        });
    this.queueConnection.on("error", (err) => {
      this.logger.warn(`BullMQ Redis error: ${err.message}`);
    });

    this.executionQueue = new Queue<ExecutionJobPayload>(QUEUE_NAMES.workflowExecution, {
      connection: this.queueConnection,
      prefix: env.WORKER_QUEUE_PREFIX,
    });
    this.resumeQueue = new Queue<ExecutionResumeJobPayload>(QUEUE_NAMES.workflowResume, {
      connection: this.queueConnection,
      prefix: env.WORKER_QUEUE_PREFIX,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.executionQueue.close();
    await this.resumeQueue.close();
    if (this.queueConnection.status !== "end") {
      try {
        await this.queueConnection.quit();
      } catch {
        this.queueConnection.disconnect();
      }
    }
  }

  async startExecution(
    workspaceId: string,
    workflowId: string,
    userId: string,
    correlationId: string,
    dto: ExecuteWorkflowDto,
  ) {
    const safeTriggerPayload = redactSensitiveValue(dto.triggerInput) as Prisma.InputJsonValue;

    // Atomically snapshot the immutable WorkflowVersion and create the QUEUED execution row.
    const execution = await this.prisma.$transaction(async (tx) => {
      const version = await this.workflows.createAutoSnapshotForExecution(
        workspaceId,
        workflowId,
        userId,
        tx,
      );

      return tx.workflowExecution.create({
        data: {
          workspaceId,
          workflowId,
          workflowVersionId: version.id,
          triggerType: dto.triggerType,
          status: "QUEUED",
          idempotencyKey: dto.idempotencyKey ?? null,
          triggerPayload: safeTriggerPayload,
          triggeredById: userId,
          correlationId,
          lastSequence: 0,
        },
        select: {
          id: true,
          workspaceId: true,
          workflowId: true,
          workflowVersionId: true,
          triggerType: true,
          status: true,
          correlationId: true,
          queuedAt: true,
        },
      });
    });

    const jobPayload: ExecutionJobPayload = {
      executionId: execution.id,
      workflowId: execution.workflowId,
      workflowVersionId: execution.workflowVersionId,
      workspaceId: execution.workspaceId,
      correlationId: execution.correlationId,
      triggerType: execution.triggerType,
    };

    await this.enqueueExecutionJob(jobPayload, `exec-${execution.id}`);

    return {
      executionId: execution.id,
      workflowId: execution.workflowId,
      workflowVersionId: execution.workflowVersionId,
      status: execution.status,
      correlationId: execution.correlationId,
      queuedAt: execution.queuedAt,
    };
  }

  /**
   * Enqueues an already-persisted QUEUED WorkflowExecution onto the Phase 4 BullMQ pipeline.
   * Reused by manual and webhook triggers so lifecycle events (EXECUTION_CREATED ->
   * EXECUTION_QUEUED, or EXECUTION_FAILED on queue outage) stay uniform across entry points.
   */
  async enqueueExecutionJob(jobPayload: ExecutionJobPayload, jobId?: string): Promise<string> {
    await this.events.publish({
      executionId: jobPayload.executionId,
      workspaceId: jobPayload.workspaceId,
      workflowId: jobPayload.workflowId,
      workflowVersionId: jobPayload.workflowVersionId,
      eventType: "EXECUTION_CREATED",
      dedupKey: "exec:created",
      payload: {
        triggerType: jobPayload.triggerType,
        ...(jobPayload.triggerId ? { triggerId: jobPayload.triggerId } : {}),
      },
    });

    try {
      const job = await this.executionQueue.add("execute", jobPayload, {
        jobId: jobId ?? `exec-${jobPayload.executionId}`,
        attempts: 2,
        backoff: { type: "exponential", delay: 500 },
        removeOnComplete: 200,
        removeOnFail: 500,
      });

      const resolvedJobId = String(job.id ?? "");
      await this.prisma.workflowExecution.update({
        where: { id: jobPayload.executionId },
        data: { queueJobId: resolvedJobId },
      });
      await this.events.publish({
        executionId: jobPayload.executionId,
        workspaceId: jobPayload.workspaceId,
        workflowId: jobPayload.workflowId,
        workflowVersionId: jobPayload.workflowVersionId,
        eventType: "EXECUTION_QUEUED",
        dedupKey: "exec:queued",
        payload: {
          queueJobId: resolvedJobId,
          triggerType: jobPayload.triggerType,
          ...(jobPayload.triggerId ? { triggerId: jobPayload.triggerId } : {}),
        },
      });
      return resolvedJobId;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Queue unavailable";
      this.logger.error(
        `[${jobPayload.correlationId}] Failed to enqueue execution ${jobPayload.executionId}: ${msg}`,
      );
      await this.prisma.workflowExecution.update({
        where: { id: jobPayload.executionId },
        data: {
          status: "FAILED",
          errorCode: "QUEUE_UNAVAILABLE",
          errorMessage: "Failed to enqueue execution job.",
          finishedAt: new Date(),
        },
      });
      await this.events.publish({
        executionId: jobPayload.executionId,
        workspaceId: jobPayload.workspaceId,
        workflowId: jobPayload.workflowId,
        workflowVersionId: jobPayload.workflowVersionId,
        eventType: "EXECUTION_FAILED",
        dedupKey: "exec:failed",
        payload: {
          errorCode: "QUEUE_UNAVAILABLE",
          errorMessage: "Failed to enqueue execution job.",
        },
      });
      throw new AppHttpException(
        HttpStatus.SERVICE_UNAVAILABLE,
        "QUEUE_UNAVAILABLE",
        "Execution queue is currently unavailable.",
      );
    }
  }

  async list(workspaceId: string, query: ListExecutionsQueryDto, workflowIdOverride?: string) {
    const cursorPayload = query.cursor ? decodeCursor(query.cursor) : undefined;
    const workflowId = workflowIdOverride ?? query.workflowId;

    const rows = await this.prisma.workflowExecution.findMany({
      where: {
        workspaceId,
        ...(workflowId ? { workflowId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.triggerType ? { triggerType: query.triggerType } : {}),
        ...(query.from || query.to
          ? {
              queuedAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
        ...(cursorPayload
          ? {
              OR: [
                { queuedAt: { lt: new Date(cursorPayload.ts) } },
                { queuedAt: new Date(cursorPayload.ts), id: { lt: cursorPayload.id } },
              ],
            }
          : {}),
      },
      take: query.limit + 1,
      orderBy: [{ queuedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        workspaceId: true,
        workflowId: true,
        workflowVersionId: true,
        triggerType: true,
        status: true,
        errorCode: true,
        errorMessage: true,
        correlationId: true,
        triggeredById: true,
        queuedAt: true,
        startedAt: true,
        finishedAt: true,
        resumeAt: true,
        durationMs: true,
      },
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      pageInfo: {
        hasMore,
        nextCursor:
          hasMore && last ? encodeCursor({ id: last.id, ts: last.queuedAt.toISOString() }) : null,
      },
    };
  }

  async getById(workspaceId: string, executionId: string) {
    const execution = await this.prisma.workflowExecution.findFirst({
      where: { id: executionId, workspaceId },
      include: {
        nodeExecutions: {
          orderBy: [{ startedAt: "asc" }, { nodeId: "asc" }, { attempt: "asc" }],
          select: {
            id: true,
            nodeId: true,
            nodeType: true,
            nodeVersion: true,
            attempt: true,
            status: true,
            inputSummary: true,
            output: true,
            outputTruncated: true,
            activeHandles: true,
            skipReason: true,
            errorCode: true,
            errorMessage: true,
            metadata: true,
            startedAt: true,
            finishedAt: true,
            durationMs: true,
          },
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

    const progress = await this.events.getProgress(workspaceId, executionId);
    return { ...execution, progress };
  }

  async getNodeExecutionDetails(workspaceId: string, executionId: string, nodeId: string) {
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

    const attempts = await this.prisma.nodeExecution.findMany({
      where: { executionId, nodeId },
      orderBy: [{ attempt: "asc" }],
      select: {
        id: true,
        executionId: true,
        nodeId: true,
        nodeType: true,
        nodeVersion: true,
        attempt: true,
        status: true,
        inputSummary: true,
        output: true,
        outputTruncated: true,
        activeHandles: true,
        skipReason: true,
        errorCode: true,
        errorMessage: true,
        metadata: true,
        startedAt: true,
        finishedAt: true,
        durationMs: true,
      },
    });

    if (attempts.length === 0) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "NODE_EXECUTION_NOT_FOUND",
        `Node execution "${nodeId}" not found for execution "${executionId}".`,
      );
    }

    return { executionId, nodeId, attempts };
  }

  async getLogs(workspaceId: string, executionId: string, query: ListExecutionLogsQueryDto) {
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

    const rows = await this.prisma.executionLog.findMany({
      where: {
        executionId,
        sequence: { gt: query.afterSeq },
        ...(query.level ? { level: query.level } : {}),
        ...(query.nodeId ? { nodeId: query.nodeId } : {}),
      },
      take: query.limit + 1,
      orderBy: [{ sequence: "asc" }],
      select: {
        id: true,
        executionId: true,
        nodeExecutionId: true,
        nodeId: true,
        sequence: true,
        level: true,
        eventType: true,
        message: true,
        meta: true,
        timestamp: true,
      },
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const lastSequence = items[items.length - 1]?.sequence ?? query.afterSeq;

    return {
      items,
      pageInfo: {
        hasMore,
        lastSequence,
      },
    };
  }

  async cancel(workspaceId: string, executionId: string, userId: string) {
    const existing = await this.prisma.workflowExecution.findFirst({
      where: { id: executionId, workspaceId },
      select: {
        id: true,
        workflowId: true,
        workflowVersionId: true,
        status: true,
        startedAt: true,
        queuedAt: true,
      },
    });

    if (!existing) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        "EXECUTION_NOT_FOUND",
        "Execution not found.",
      );
    }

    if (isTerminalExecutionStatus(existing.status)) {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        "INVALID_STATE_TRANSITION",
        `Cannot cancel execution in terminal state "${existing.status}".`,
      );
    }

    const now = new Date();

    // Signal worker via Redis flag (best-effort; DB cancelRequestedAt is authoritative).
    try {
      await this.redis.setCancelFlag(executionCancelFlagKey(executionId));
    } catch (err) {
      this.logger.warn(
        `Failed to set Redis cancel flag for ${executionId}: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }

    if (existing.status === "QUEUED" || existing.status === "WAITING") {
      const updated = await this.prisma.workflowExecution.updateMany({
        where: {
          id: executionId,
          workspaceId,
          status: { in: ["QUEUED", "WAITING"] },
        },
        data: {
          status: "CANCELLED",
          cancelRequestedAt: now,
          cancelledById: userId,
          finishedAt: now,
          resumeAt: null,
          durationMs: Math.max(0, now.getTime() - (existing.startedAt ?? existing.queuedAt).getTime()),
        },
      });

      if (updated.count === 1) {
        // Best-effort removal of queued/delayed jobs so worker doesn't wake up unnecessarily.
        try {
          const execJob = await this.executionQueue.getJob(`exec-${executionId}`);
          await execJob?.remove();
        } catch {
          // Safe to ignore; worker checks DB status before running.
        }
        await this.events.publish({
          executionId,
          workspaceId,
          workflowId: existing.workflowId,
          workflowVersionId: existing.workflowVersionId,
          eventType: "EXECUTION_CANCELLED",
          dedupKey: "exec:cancelled",
          payload: { cancelledById: userId, previousStatus: existing.status },
        });
        return {
          executionId,
          status: "CANCELLED",
          cancelRequestedAt: now,
        };
      }
    }

    // Running execution: set cancelRequestedAt so worker aborts cooperatively.
    const markResult = await this.prisma.workflowExecution.updateMany({
      where: { id: executionId, workspaceId, status: "RUNNING" },
      data: { cancelRequestedAt: now, cancelledById: userId },
    });

    if (markResult.count !== 1) {
      const latest = await this.prisma.workflowExecution.findUnique({
        where: { id: executionId },
        select: { status: true },
      });
      if (latest && isTerminalExecutionStatus(latest.status)) {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          "INVALID_STATE_TRANSITION",
          `Cannot cancel execution in terminal state "${latest.status}".`,
        );
      }
    }

    return {
      executionId,
      status: "RUNNING",
      cancelRequestedAt: now,
      message: "Cancellation requested; execution will stop at the next cooperative boundary.",
    };
  }
}
