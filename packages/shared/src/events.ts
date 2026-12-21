import { z } from "zod";
import type { ExecutionStatus } from "./execution-state.js";

/**
 * Canonical Phase 6 execution event, progress, worker heartbeat, and Socket.IO contracts.
 * Shared across apps/api, apps/worker, and the independent frontend workstream.
 */
export const EXECUTION_EVENTS_CHANNEL = "flowforge:events";
export const WORKER_HEARTBEATS_SET = "flowforge:workers";

export function workerHeartbeatKey(workerId: string): string {
  return `flowforge:worker:${workerId}`;
}

export const EXECUTION_EVENT_TYPES = [
  "EXECUTION_CREATED",
  "EXECUTION_QUEUED",
  "EXECUTION_STARTED",
  "EXECUTION_WAITING",
  "EXECUTION_RESUMED",
  "EXECUTION_PROGRESS",
  "EXECUTION_COMPLETED",
  "EXECUTION_FAILED",
  "EXECUTION_CANCELLED",
  "NODE_STARTED",
  "NODE_WAITING",
  "NODE_RETRY_SCHEDULED",
  "NODE_COMPLETED",
  "NODE_FAILED",
  "NODE_SKIPPED",
  "NODE_CANCELLED",
] as const;

export type ExecutionEventType = (typeof EXECUTION_EVENT_TYPES)[number];

export const MAX_EVENT_PAYLOAD_BYTES = 16 * 1024;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 5_000;
export const DEFAULT_WORKER_STALE_MS = 15_000;
export const DEFAULT_HEARTBEAT_TTL_SECONDS = 30;

export interface ExecutionEventEnvelope {
  id: string;
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  workspaceId: string;
  nodeExecutionId: string | null;
  nodeId: string | null;
  eventType: ExecutionEventType;
  sequence: number;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface ExecutionProgressSummary {
  executionId: string;
  status: ExecutionStatus;
  totalNodes: number;
  completedNodes: number;
  failedNodes: number;
  skippedNodes: number;
  waitingNodes: number;
  runningNodes: number;
  pendingNodes: number;
  cancelledNodes: number;
  /** Exact terminal count across reachable/tracked nodes; no fabricated % estimates. */
  updatedAt: string;
}

export type WorkerHealthState = "HEALTHY" | "SHUTTING_DOWN" | "STALE";

export interface WorkerHeartbeatPayload {
  workerId: string;
  instanceId?: string;
  status: Exclude<WorkerHealthState, "STALE">;
  startedAt: string;
  lastHeartbeatAt: string;
  concurrency: number;
  activeJobs: number;
  queues: string[];
}

export interface WorkerHealthSnapshot extends Omit<WorkerHeartbeatPayload, "status"> {
  status: WorkerHealthState;
  ageMs: number;
}

export const REALTIME_NAMESPACE = "/realtime";

export const REALTIME_EVENTS = {
  // Client -> Server
  executionSubscribe: "execution:subscribe",
  executionUnsubscribe: "execution:unsubscribe",
  executionReplay: "execution:replay",
  workspaceSubscribe: "workspace:subscribe",
  workspaceUnsubscribe: "workspace:unsubscribe",
  // Server -> Client
  executionEvent: "execution:event",
  executionLog: "execution:log",
  workerStatus: "worker:status",
} as const;

export const executionSubscribeSchema = z
  .object({
    executionId: z.string().uuid(),
    afterSeq: z.number().int().min(0).optional(),
  })
  .strict();

export const executionUnsubscribeSchema = z
  .object({
    executionId: z.string().uuid(),
  })
  .strict();

export const executionReplaySchema = z
  .object({
    executionId: z.string().uuid(),
    afterSeq: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(100),
  })
  .strict();

export const workspaceSubscribeSchema = z
  .object({
    workspaceId: z.string().uuid(),
  })
  .strict();

export const executionEventEnvelopeSchema = z.object({
  id: z.string().uuid(),
  executionId: z.string().uuid(),
  workflowId: z.string().uuid(),
  workflowVersionId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  nodeExecutionId: z.string().uuid().nullable(),
  nodeId: z.string().nullable(),
  eventType: z.enum(EXECUTION_EVENT_TYPES),
  sequence: z.number().int().min(1),
  timestamp: z.string(),
  payload: z.record(z.unknown()),
});
