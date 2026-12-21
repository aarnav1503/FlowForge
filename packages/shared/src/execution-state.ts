/**
 * Canonical Phase 4 execution and node execution state machines.
 * Shared across apps/api and apps/worker so transitions remain strictly deterministic.
 */
export const EXECUTION_STATUSES = [
  "QUEUED",
  "RUNNING",
  "WAITING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const NODE_EXECUTION_STATUSES = [
  "PENDING",
  "RUNNING",
  "WAITING",
  "COMPLETED",
  "FAILED",
  "SKIPPED",
  "CANCELLED",
] as const;
export type NodeExecutionStatus = (typeof NODE_EXECUTION_STATUSES)[number];

export const TERMINAL_EXECUTION_STATUSES: ReadonlySet<ExecutionStatus> = new Set([
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);

export const TERMINAL_NODE_STATUSES: ReadonlySet<NodeExecutionStatus> = new Set([
  "COMPLETED",
  "FAILED",
  "SKIPPED",
  "CANCELLED",
]);

export const EXECUTION_STATUS_TRANSITIONS: Readonly<
  Record<ExecutionStatus, readonly ExecutionStatus[]>
> = {
  QUEUED: ["RUNNING", "FAILED", "CANCELLED"],
  RUNNING: ["WAITING", "COMPLETED", "FAILED", "CANCELLED"],
  WAITING: ["RUNNING", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
};

export const NODE_STATUS_TRANSITIONS: Readonly<
  Record<NodeExecutionStatus, readonly NodeExecutionStatus[]>
> = {
  PENDING: ["RUNNING", "SKIPPED", "CANCELLED"],
  RUNNING: ["WAITING", "COMPLETED", "FAILED", "CANCELLED"],
  WAITING: ["RUNNING", "COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: [],
  SKIPPED: [],
  CANCELLED: [],
};

export function isTerminalExecutionStatus(status: ExecutionStatus): boolean {
  return TERMINAL_EXECUTION_STATUSES.has(status);
}

export function isTerminalNodeStatus(status: NodeExecutionStatus): boolean {
  return TERMINAL_NODE_STATUSES.has(status);
}

export function canTransitionExecutionStatus(from: ExecutionStatus, to: ExecutionStatus): boolean {
  return EXECUTION_STATUS_TRANSITIONS[from].includes(to);
}

export function canTransitionNodeStatus(
  from: NodeExecutionStatus,
  to: NodeExecutionStatus,
): boolean {
  return NODE_STATUS_TRANSITIONS[from].includes(to);
}

export function assertExecutionTransition(from: ExecutionStatus, to: ExecutionStatus): void {
  if (!canTransitionExecutionStatus(from, to)) {
    throw new Error(`Invalid execution state transition: ${from} -> ${to}`);
  }
}

export function assertNodeTransition(from: NodeExecutionStatus, to: NodeExecutionStatus): void {
  if (!canTransitionNodeStatus(from, to)) {
    throw new Error(`Invalid node state transition: ${from} -> ${to}`);
  }
}

export interface ExecutionJobPayload {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  workspaceId: string;
  correlationId: string;
  triggerType: "MANUAL" | "WEBHOOK" | "RETRY" | "SCHEDULE";
  triggerId?: string;
}

export interface ExecutionResumeJobPayload extends ExecutionJobPayload {
  resumeNodeId: string;
  resumeAttempt: number;
}

export function executionCancelFlagKey(executionId: string): string {
  return `flowforge:exec:cancel:${executionId}`;
}

export function webhookRateLimitKey(triggerId: string, windowBucket: number): string {
  return `flowforge:rl:wh:${triggerId}:${windowBucket}`;
}

export function webhookReplayKey(digestHex: string): string {
  return `flowforge:wh:replay:${digestHex}`;
}
