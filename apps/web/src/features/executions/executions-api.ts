import { getWebEnv } from "@/env";
import { apiGet, apiPost } from "@/lib/api-client";
import type {
  CancelExecutionResponse,
  ExecutionDetailDto,
  ExecutionEventsResponse,
  ExecutionListResponse,
  ExecutionLogsResponse,
  ExecutionNodeAttemptsResponse,
  ListExecutionEventsParams,
  ListExecutionLogsParams,
  ListExecutionsParams,
  StartExecutionRequest,
  StartExecutionResponse,
} from "./types";

interface RequestOpts {
  workspaceId?: string;
  signal?: AbortSignal;
}

export function getRealtimeOrigin(): string {
  const { VITE_API_BASE_URL } = getWebEnv();
  return new URL(VITE_API_BASE_URL).origin;
}

export function startWorkflowExecution(
  workflowId: string,
  body: StartExecutionRequest,
  opts: RequestOpts = {},
): Promise<StartExecutionResponse> {
  return apiPost<StartExecutionResponse>(`/workflows/${workflowId}/execute`, body, opts);
}

export function listExecutions(
  params: ListExecutionsParams = {},
  opts: RequestOpts = {},
): Promise<ExecutionListResponse> {
  return apiGet<ExecutionListResponse>("/executions", {
    ...opts,
    query: {
      limit: params.limit,
      cursor: params.cursor,
      workflowId: params.workflowId,
      status: params.status,
      triggerType: params.triggerType,
    },
  });
}

export function listWorkflowExecutions(
  workflowId: string,
  params: Omit<ListExecutionsParams, "workflowId"> = {},
  opts: RequestOpts = {},
): Promise<ExecutionListResponse> {
  return apiGet<ExecutionListResponse>(`/workflows/${workflowId}/executions`, {
    ...opts,
    query: {
      limit: params.limit,
      cursor: params.cursor,
      status: params.status,
      triggerType: params.triggerType,
    },
  });
}

export function getExecutionById(
  executionId: string,
  opts: RequestOpts = {},
): Promise<ExecutionDetailDto> {
  return apiGet<ExecutionDetailDto>(`/executions/${executionId}`, opts);
}

export function getExecutionNodeAttempts(
  executionId: string,
  nodeId: string,
  opts: RequestOpts = {},
): Promise<ExecutionNodeAttemptsResponse> {
  return apiGet<ExecutionNodeAttemptsResponse>(
    `/executions/${executionId}/nodes/${encodeURIComponent(nodeId)}`,
    opts,
  );
}

export function getExecutionLogs(
  executionId: string,
  params: ListExecutionLogsParams = {},
  opts: RequestOpts = {},
): Promise<ExecutionLogsResponse> {
  return apiGet<ExecutionLogsResponse>(`/executions/${executionId}/logs`, {
    ...opts,
    query: {
      limit: params.limit,
      afterSeq: params.afterSeq,
      level: params.level,
      nodeId: params.nodeId,
    },
  });
}

export function getExecutionEvents(
  executionId: string,
  params: ListExecutionEventsParams = {},
  opts: RequestOpts = {},
): Promise<ExecutionEventsResponse> {
  return apiGet<ExecutionEventsResponse>(`/executions/${executionId}/events`, {
    ...opts,
    query: {
      limit: params.limit,
      afterSeq: params.afterSeq,
      eventType: params.eventType,
      nodeId: params.nodeId,
    },
  });
}

export function cancelExecution(
  executionId: string,
  opts: RequestOpts = {},
): Promise<CancelExecutionResponse> {
  return apiPost<CancelExecutionResponse>(`/executions/${executionId}/cancel`, undefined, opts);
}
