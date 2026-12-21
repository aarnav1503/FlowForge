import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  getNextCronRun,
  redactSensitiveValue,
  type ExecutionJobPayload,
} from "@flowforge/shared";
import type { ExecutionEventPublisher } from "./event-publisher.js";

export interface ScheduleConfig {
  cronExpression: string;
  timezone: string;
  catchUpPolicy?: "SKIP_MISSED" | "RUN_ONCE";
  payload?: Record<string, unknown>;
}

export interface ScheduledDispatcherOptions {
  prisma: PrismaClient;
  enqueueExecution: (payload: ExecutionJobPayload, jobId: string) => Promise<string | void>;
  eventPublisher?: ExecutionEventPublisher;
  batchSize?: number;
  /** Consider a schedule "missed" if now exceeds nextRunAt by more than graceMs (default 120s). */
  missedGraceMs?: number;
}

export interface DispatchSummary {
  claimed: number;
  enqueued: number;
  skippedMissed: number;
  errors: number;
}

interface DueTriggerRow {
  id: string;
  workspace_id: string;
  workflow_id: string;
  workflow_version_id: string;
  config: unknown;
  next_run_at: Date;
}

/**
 * Multi-worker-safe, database-backed cron scheduler.
 * Claims due schedules with `FOR UPDATE SKIP LOCKED`, enforces bounded catch-up
 * (`SKIP_MISSED` or `RUN_ONCE`), deduplicates via `(trigger_id, scheduled_for)`,
 * and enqueues executions onto the existing Phase 4 BullMQ pipeline.
 */
export class ScheduledTriggerDispatcher {
  private readonly prisma: PrismaClient;
  private readonly enqueueExecution: ScheduledDispatcherOptions["enqueueExecution"];
  private readonly eventPublisher?: ExecutionEventPublisher;
  private readonly batchSize: number;
  private readonly missedGraceMs: number;

  constructor(options: ScheduledDispatcherOptions) {
    this.prisma = options.prisma;
    this.enqueueExecution = options.enqueueExecution;
    this.eventPublisher = options.eventPublisher;
    this.batchSize = options.batchSize ?? 20;
    this.missedGraceMs = options.missedGraceMs ?? 120_000;
  }

  async dispatchDue(now: Date = new Date()): Promise<DispatchSummary> {
    const summary: DispatchSummary = {
      claimed: 0,
      enqueued: 0,
      skippedMissed: 0,
      errors: 0,
    };

    const jobsToEnqueue: Array<{ payload: ExecutionJobPayload; jobId: string; triggerId: string }> =
      [];

    await this.prisma.$transaction(async (tx) => {
      const dueRows = await tx.$queryRaw<DueTriggerRow[]>`
        SELECT t.id, t.workspace_id, t.workflow_id, t.workflow_version_id, t.config, t.next_run_at
        FROM triggers t
        INNER JOIN workflows w ON w.id = t.workflow_id
        WHERE t.type = 'SCHEDULE'
          AND t.enabled = true
          AND t.deleted_at IS NULL
          AND w.deleted_at IS NULL
          AND t.next_run_at IS NOT NULL
          AND t.next_run_at <= ${now}
        ORDER BY t.next_run_at ASC
        LIMIT ${this.batchSize}
        FOR UPDATE OF t SKIP LOCKED
      `;

      summary.claimed = dueRows.length;

      for (const row of dueRows) {
        const cfg = (row.config ?? {}) as Partial<ScheduleConfig>;
        if (!cfg.cronExpression || !cfg.timezone) {
          summary.errors += 1;
          await tx.trigger.update({
            where: { id: row.id },
            data: { enabled: false, nextRunAt: null, lastFailureAt: now, lastErrorCode: "INVALID_SCHEDULE_CONFIG" },
          });
          continue;
        }

        let nextRunAt: Date;
        try {
          // Always advance strictly past `now` so downtime never creates unbounded catch-up bursts.
          nextRunAt = getNextCronRun(cfg.cronExpression, cfg.timezone, now);
        } catch {
          summary.errors += 1;
          await tx.trigger.update({
            where: { id: row.id },
            data: { enabled: false, nextRunAt: null, lastFailureAt: now, lastErrorCode: "INVALID_CRON_EXPRESSION" },
          });
          continue;
        }

        const scheduledFor = row.next_run_at;
        const isMissed = now.getTime() - scheduledFor.getTime() > this.missedGraceMs;
        const policy = cfg.catchUpPolicy ?? "SKIP_MISSED";

        if (isMissed && policy === "SKIP_MISSED") {
          summary.skippedMissed += 1;
          await tx.trigger.update({
            where: { id: row.id },
            data: { nextRunAt },
          });
          continue;
        }

        const correlationId = randomUUID();
        const safePayload = redactSensitiveValue({
          scheduledFor: scheduledFor.toISOString(),
          timezone: cfg.timezone,
          cronExpression: cfg.cronExpression,
          caughtUp: isMissed,
          body: cfg.payload ?? {},
        }) as Prisma.InputJsonValue;

        // Idempotent insert: unique (trigger_id, scheduled_for) guarantees zero duplicates.
        const existing = await tx.workflowExecution.findUnique({
          where: {
            triggerId_scheduledFor: {
              triggerId: row.id,
              scheduledFor,
            },
          },
          select: { id: true },
        });

        await tx.trigger.update({
          where: { id: row.id },
          data: { nextRunAt, lastTriggeredAt: now, lastErrorCode: null },
        });

        if (existing) {
          continue;
        }

        const exec = await tx.workflowExecution.create({
          data: {
            workspaceId: row.workspace_id,
            workflowId: row.workflow_id,
            workflowVersionId: row.workflow_version_id,
            triggerType: "SCHEDULE",
            triggerId: row.id,
            scheduledFor,
            status: "QUEUED",
            idempotencyKey: `sched:${row.id}:${scheduledFor.toISOString()}`,
            triggerPayload: safePayload,
            correlationId,
            lastSequence: 0,
          },
          select: { id: true },
        });

        jobsToEnqueue.push({
          triggerId: row.id,
          jobId: `sched-${row.id}-${scheduledFor.getTime()}`,
          payload: {
            executionId: exec.id,
            workflowId: row.workflow_id,
            workflowVersionId: row.workflow_version_id,
            workspaceId: row.workspace_id,
            correlationId,
            triggerType: "SCHEDULE",
            triggerId: row.id,
          },
        });
      }
    });

    for (const item of jobsToEnqueue) {
      if (this.eventPublisher) {
        await this.eventPublisher.publish({
          executionId: item.payload.executionId,
          workspaceId: item.payload.workspaceId,
          workflowId: item.payload.workflowId,
          workflowVersionId: item.payload.workflowVersionId,
          eventType: "EXECUTION_CREATED",
          dedupKey: "exec:created",
          payload: {
            triggerType: item.payload.triggerType,
            triggerId: item.triggerId,
          },
        });
      }
      try {
        const jobId = await this.enqueueExecution(item.payload, item.jobId);
        if (jobId) {
          await this.prisma.workflowExecution.update({
            where: { id: item.payload.executionId },
            data: { queueJobId: String(jobId) },
          });
        }
        if (this.eventPublisher) {
          await this.eventPublisher.publish({
            executionId: item.payload.executionId,
            workspaceId: item.payload.workspaceId,
            workflowId: item.payload.workflowId,
            workflowVersionId: item.payload.workflowVersionId,
            eventType: "EXECUTION_QUEUED",
            dedupKey: "exec:queued",
            payload: {
              queueJobId: jobId ? String(jobId) : null,
              triggerType: item.payload.triggerType,
              triggerId: item.triggerId,
            },
          });
        }
        summary.enqueued += 1;
      } catch {
        summary.errors += 1;
        await this.prisma.workflowExecution.update({
          where: { id: item.payload.executionId },
          data: {
            status: "FAILED",
            errorCode: "QUEUE_UNAVAILABLE",
            errorMessage: "Failed to enqueue scheduled execution.",
            finishedAt: new Date(),
          },
        });
        if (this.eventPublisher) {
          await this.eventPublisher.publish({
            executionId: item.payload.executionId,
            workspaceId: item.payload.workspaceId,
            workflowId: item.payload.workflowId,
            workflowVersionId: item.payload.workflowVersionId,
            eventType: "EXECUTION_FAILED",
            dedupKey: "exec:failed",
            payload: {
              errorCode: "QUEUE_UNAVAILABLE",
              errorMessage: "Failed to enqueue scheduled execution.",
            },
          });
        }
        await this.prisma.trigger.update({
          where: { id: item.triggerId },
          data: { lastFailureAt: new Date(), lastErrorCode: "QUEUE_UNAVAILABLE" },
        });
      }
    }

    return summary;
  }
}
