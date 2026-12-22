export type WorkflowStatus = "DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED";

export type ExecutionStatus =
  | "QUEUED"
  | "RUNNING"
  | "WAITING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type ExecutionTriggerType = "MANUAL" | "WEBHOOK" | "RETRY" | "SCHEDULE";

export interface PageInfo {
  hasMore: boolean;
  nextCursor: string | null;
}

export interface WorkflowSummary {
  id: string;
  workspaceId: string;
  createdById: string;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  schemaVersion: string;
  draftRevision: number;
  activeVersionId: string | null;
  latestVersionNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowListResponse {
  items: WorkflowSummary[];
  pageInfo: PageInfo;
}

export interface ExecutionSummary {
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
  items: ExecutionSummary[];
  pageInfo: PageInfo;
}

export type AsyncSectionState<T> =
  | { status: "loading" }
  | { status: "success"; data: T }
  | { status: "error"; error: Error; unauthenticated: boolean };

export interface OverviewMetrics {
  totalWorkflows: number;
  activeWorkflows: number;
  workflowsHasMore: boolean;
  totalExecutions: number;
  completedExecutions: number;
  failedExecutions: number;
  executionsHasMore: boolean;
}
