import type { WorkflowEdge } from "@flowforge/workflow-schema";
import type {
  ExecutionDetailDto,
  ExecutionEventEnvelope,
  ExecutionLogDto,
  ExecutionStatus,
  NodeExecutionDto,
  NodeExecutionStatus,
} from "./types";

export interface ExecutionTraceOverlay {
  latestByNodeId: Map<string, NodeExecutionDto>;
  attemptsByNodeId: Map<string, NodeExecutionDto[]>;
  traversedEdgeIds: Set<string>;
  untakenEdgeIds: Set<string>;
  activeNodeId: string | null;
  hasExplicitEdgeHandles: boolean;
}

/**
 * Deterministically maps real execution node attempts onto graph nodes and edges.
 *
 * CRITICAL: Edge traversal is ONLY marked when the source node's latest attempt
 * explicitly completed AND emitted `edge.sourceHandle` inside `activeHandles`.
 * Never inferred merely because both endpoints ran.
 */
export function buildExecutionTraceOverlay(
  execution: ExecutionDetailDto | null,
  edges: WorkflowEdge[],
): ExecutionTraceOverlay {
  const latestByNodeId = new Map<string, NodeExecutionDto>();
  const attemptsByNodeId = new Map<string, NodeExecutionDto[]>();
  const traversedEdgeIds = new Set<string>();
  const untakenEdgeIds = new Set<string>();

  if (!execution) {
    return {
      latestByNodeId,
      attemptsByNodeId,
      traversedEdgeIds,
      untakenEdgeIds,
      activeNodeId: null,
      hasExplicitEdgeHandles: false,
    };
  }

  let hasExplicitEdgeHandles = false;

  for (const nodeExec of execution.nodeExecutions) {
    const existingList = attemptsByNodeId.get(nodeExec.nodeId) ?? [];
    existingList.push(nodeExec);
    attemptsByNodeId.set(nodeExec.nodeId, existingList);

    const prev = latestByNodeId.get(nodeExec.nodeId);
    if (!prev || nodeExec.attempt >= prev.attempt) {
      latestByNodeId.set(nodeExec.nodeId, nodeExec);
    }

    if (nodeExec.activeHandles && nodeExec.activeHandles.length > 0) {
      hasExplicitEdgeHandles = true;
    }
  }

  // Keep each node's attempt array deterministically ordered by attempt number.
  for (const [nodeId, list] of attemptsByNodeId.entries()) {
    list.sort((a, b) => a.attempt - b.attempt);
    attemptsByNodeId.set(nodeId, list);
  }

  let activeNodeId: string | null = null;
  for (const [nodeId, latest] of latestByNodeId.entries()) {
    if (latest.status === "RUNNING") {
      activeNodeId = nodeId;
      break;
    }
  }

  for (const edge of edges) {
    const sourceResult = latestByNodeId.get(edge.source);
    const targetResult = latestByNodeId.get(edge.target);

    if (!sourceResult) {
      continue;
    }

    const handleActivated =
      sourceResult.status === "COMPLETED" &&
      Array.isArray(sourceResult.activeHandles) &&
      sourceResult.activeHandles.includes(edge.sourceHandle);

    if (handleActivated && targetResult && targetResult.status !== "SKIPPED") {
      traversedEdgeIds.add(edge.id);
    } else if (
      sourceResult.status === "SKIPPED" ||
      sourceResult.status === "FAILED" ||
      sourceResult.status === "CANCELLED" ||
      (sourceResult.status === "COMPLETED" &&
        Array.isArray(sourceResult.activeHandles) &&
        sourceResult.activeHandles.length > 0 &&
        !sourceResult.activeHandles.includes(edge.sourceHandle))
    ) {
      untakenEdgeIds.add(edge.id);
    }
  }

  return {
    latestByNodeId,
    attemptsByNodeId,
    traversedEdgeIds,
    untakenEdgeIds,
    activeNodeId,
    hasExplicitEdgeHandles,
  };
}

const EVENT_TO_EXECUTION_STATUS: Partial<Record<ExecutionEventEnvelope["eventType"], ExecutionStatus>> = {
  EXECUTION_CREATED: "QUEUED",
  EXECUTION_QUEUED: "QUEUED",
  EXECUTION_STARTED: "RUNNING",
  EXECUTION_WAITING: "WAITING",
  EXECUTION_RESUMED: "RUNNING",
  EXECUTION_COMPLETED: "COMPLETED",
  EXECUTION_FAILED: "FAILED",
  EXECUTION_CANCELLED: "CANCELLED",
};

const EVENT_TO_NODE_STATUS: Partial<Record<ExecutionEventEnvelope["eventType"], NodeExecutionStatus>> = {
  NODE_STARTED: "RUNNING",
  NODE_WAITING: "WAITING",
  NODE_RETRY_SCHEDULED: "WAITING",
  NODE_COMPLETED: "COMPLETED",
  NODE_FAILED: "FAILED",
  NODE_SKIPPED: "SKIPPED",
  NODE_CANCELLED: "CANCELLED",
};

/**
 * Applies a realtime ExecutionEventEnvelope conservatively onto the loaded
 * ExecutionDetailDto. Out-of-order / duplicate events (sequence <= lastEventSequence)
 * are ignored. Never mutates workflow graph definitions.
 */
export function applyExecutionEventToDetail(
  detail: ExecutionDetailDto,
  event: ExecutionEventEnvelope,
): ExecutionDetailDto {
  if (event.executionId !== detail.id) {
    return detail;
  }

  const currentSeq = detail.lastEventSequence ?? 0;
  if (event.sequence <= currentSeq) {
    return detail;
  }

  let nextStatus = detail.status;
  const mappedExecStatus = EVENT_TO_EXECUTION_STATUS[event.eventType];
  if (mappedExecStatus) {
    const isCurrentTerminal =
      detail.status === "COMPLETED" || detail.status === "FAILED" || detail.status === "CANCELLED";
    if (!isCurrentTerminal) {
      nextStatus = mappedExecStatus;
    }
  }

  let nextNodeExecutions = detail.nodeExecutions;
  const mappedNodeStatus = EVENT_TO_NODE_STATUS[event.eventType];
  if (event.nodeId && mappedNodeStatus) {
    const activeHandlesFromPayload = Array.isArray(event.payload.activeHandles)
      ? event.payload.activeHandles.filter((h): h is string => typeof h === "string")
      : undefined;
    const attemptFromPayload =
      typeof event.payload.attempt === "number" && Number.isInteger(event.payload.attempt)
        ? event.payload.attempt
        : 1;

    const existingIdx = detail.nodeExecutions.findIndex(
      (n) =>
        (event.nodeExecutionId && n.id === event.nodeExecutionId) ||
        (n.nodeId === event.nodeId && n.attempt === attemptFromPayload),
    );

    if (existingIdx >= 0) {
      const existing = detail.nodeExecutions[existingIdx];
      if (existing) {
        const updated: NodeExecutionDto = {
          ...existing,
          status: mappedNodeStatus,
          ...(activeHandlesFromPayload ? { activeHandles: activeHandlesFromPayload } : {}),
          ...(event.eventType === "NODE_COMPLETED" ||
          event.eventType === "NODE_FAILED" ||
          event.eventType === "NODE_SKIPPED" ||
          event.eventType === "NODE_CANCELLED"
            ? { finishedAt: event.timestamp }
            : {}),
        };
        nextNodeExecutions = [...detail.nodeExecutions];
        nextNodeExecutions[existingIdx] = updated;
      }
    } else {
      const nodeType =
        typeof event.payload.nodeType === "string" ? event.payload.nodeType : "unknown";
      const nodeVersion =
        typeof event.payload.nodeVersion === "number" ? event.payload.nodeVersion : 1;
      const inserted: NodeExecutionDto = {
        id: event.nodeExecutionId ?? `${event.nodeId}-a${attemptFromPayload}`,
        nodeId: event.nodeId,
        nodeType,
        nodeVersion,
        attempt: attemptFromPayload,
        status: mappedNodeStatus,
        inputSummary: null,
        output: undefined,
        outputTruncated: false,
        activeHandles: activeHandlesFromPayload ?? [],
        skipReason:
          typeof event.payload.skipReason === "string" ? event.payload.skipReason : null,
        errorCode:
          typeof event.payload.errorCode === "string" ? event.payload.errorCode : null,
        errorMessage:
          typeof event.payload.errorMessage === "string" ? event.payload.errorMessage : null,
        metadata: null,
        startedAt: event.timestamp,
        finishedAt: null,
        durationMs: null,
      };
      nextNodeExecutions = [...detail.nodeExecutions, inserted];
    }
  }

  return {
    ...detail,
    status: nextStatus,
    lastEventSequence: event.sequence,
    nodeExecutions: nextNodeExecutions,
    ...(nextStatus === "COMPLETED" || nextStatus === "FAILED" || nextStatus === "CANCELLED"
      ? { finishedAt: detail.finishedAt ?? event.timestamp }
      : {}),
  };
}

/**
 * Deduplicates and deterministically sorts execution logs by monotonic `sequence`.
 */
export function mergeExecutionLogs(
  existing: ExecutionLogDto[],
  incoming: ExecutionLogDto[],
): ExecutionLogDto[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, ExecutionLogDto>();
  for (const log of existing) {
    byId.set(log.id, log);
  }
  for (const log of incoming) {
    byId.set(log.id, log);
  }
  return [...byId.values()].sort((a, b) => a.sequence - b.sequence);
}

/**
 * Deduplicates and deterministically sorts execution events by monotonic `sequence`.
 */
export function mergeExecutionEvents(
  existing: ExecutionEventEnvelope[],
  incoming: ExecutionEventEnvelope[],
): ExecutionEventEnvelope[] {
  if (incoming.length === 0) return existing;
  const bySeq = new Map<number, ExecutionEventEnvelope>();
  for (const evt of existing) {
    bySeq.set(evt.sequence, evt);
  }
  for (const evt of incoming) {
    bySeq.set(evt.sequence, evt);
  }
  return [...bySeq.values()].sort((a, b) => a.sequence - b.sequence);
}
