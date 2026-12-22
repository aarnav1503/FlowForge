import {
  EXECUTION_EVENT_TYPES,
  EXECUTION_STATUSES,
  NODE_EXECUTION_STATUSES,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  isTerminalExecutionStatus,
  isTerminalNodeStatus,
  type ExecutionEventEnvelope,
  type ExecutionEventType,
  type ExecutionProgressSummary,
  type ExecutionStatus,
  type NodeExecutionStatus,
} from "@flowforge/shared";

export {
  EXECUTION_EVENT_TYPES,
  EXECUTION_STATUSES,
  NODE_EXECUTION_STATUSES,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  isTerminalExecutionStatus,
  isTerminalNodeStatus,
  type ExecutionEventEnvelope,
  type ExecutionEventType,
  type ExecutionProgressSummary,
  type ExecutionStatus,
  type NodeExecutionStatus,
};

export type ExecutionTriggerType = "MANUAL" | "WEBHOOK" | "RETRY" | "SCHEDULE";
export type ExecutionLogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export type RealtimeConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "unavailable";

export interface ExecutionSummaryDto {
  id: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string;
  triggerType: ExecutionTriggerType;
  status: ExecutionStatus;
  errorCode: string | null;
  errorMessage: string | null;
  correlationId: string;
  triggeredById: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  resumeAt: string | null;
  durationMs: number | null;
}

export interface ExecutionListResponse {
  items: ExecutionSummaryDto[];
  pageInfo: {
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export interface NodeExecutionDto {
  id: string;
  nodeId: string;
  nodeType: string;
  nodeVersion: number;
  attempt: number;
  status: NodeExecutionStatus;
  inputSummary: unknown;
  output: unknown;
  outputTruncated: boolean;
  activeHandles: string[];
  skipReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  metadata: unknown;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface ExecutionDetailDto extends ExecutionSummaryDto {
  queueJobId?: string | null;
  triggerPayload?: unknown;
  cancelRequestedAt?: string | null;
  cancelledById?: string | null;
  lastEventSequence?: number;
  nodeExecutions: NodeExecutionDto[];
  progress: ExecutionProgressSummary;
}

export interface ExecutionNodeAttemptsResponse {
  executionId: string;
  nodeId: string;
  attempts: Array<NodeExecutionDto & { executionId: string }>;
}

export interface ExecutionLogDto {
  id: string;
  executionId: string;
  nodeExecutionId: string | null;
  nodeId: string | null;
  sequence: number;
  level: ExecutionLogLevel;
  eventType: string;
  message: string;
  meta: unknown;
  timestamp: string;
}

export interface ExecutionLogsResponse {
  items: ExecutionLogDto[];
  pageInfo: {
    hasMore: boolean;
    lastSequence: number;
  };
}

export interface ExecutionEventsResponse {
  items: ExecutionEventEnvelope[];
  pageInfo: {
    hasMore: boolean;
    lastSequence: number;
  };
}

export interface StartExecutionRequest {
  triggerInput: Record<string, unknown>;
  triggerType?: "MANUAL" | "WEBHOOK";
  idempotencyKey?: string;
}

export interface StartExecutionResponse {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  status: ExecutionStatus;
  correlationId: string;
  queuedAt: string;
}

export interface CancelExecutionResponse {
  executionId: string;
  status: ExecutionStatus;
  cancelRequestedAt: string;
  message?: string;
}

export interface ExecutionSubscribeAck {
  ok: boolean;
  error?: string;
  executionId?: string;
  lastSequence?: number;
  replayedCount?: number;
  flushedLiveCount?: number;
  hasMore?: boolean;
}

export interface ListExecutionsParams {
  limit?: number;
  cursor?: string;
  workflowId?: string;
  status?: ExecutionStatus;
  triggerType?: ExecutionTriggerType;
}

export interface ListExecutionLogsParams {
  limit?: number;
  afterSeq?: number;
  level?: ExecutionLogLevel;
  nodeId?: string;
}

export interface ListExecutionEventsParams {
  limit?: number;
  afterSeq?: number;
  eventType?: ExecutionEventType;
  nodeId?: string;
}
