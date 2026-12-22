import { apiGet } from "@/lib/api-client";
import type { ExecutionListResponse, WorkflowListResponse } from "./types";

export const OVERVIEW_QUERY_LIMIT = 100;
export const FAILED_ATTENTION_LIMIT = 5;

export function fetchOverviewWorkflows(
  options: { signal?: AbortSignal; workspaceId?: string } = {},
): Promise<WorkflowListResponse> {
  return apiGet<WorkflowListResponse>("/workflows", {
    query: { limit: OVERVIEW_QUERY_LIMIT },
    signal: options.signal,
    workspaceId: options.workspaceId,
  });
}

export function fetchOverviewExecutions(
  options: { signal?: AbortSignal; workspaceId?: string } = {},
): Promise<ExecutionListResponse> {
  return apiGet<ExecutionListResponse>("/executions", {
    query: { limit: OVERVIEW_QUERY_LIMIT },
    signal: options.signal,
    workspaceId: options.workspaceId,
  });
}

export function fetchFailedAttentionExecutions(
  options: { signal?: AbortSignal; workspaceId?: string } = {},
): Promise<ExecutionListResponse> {
  return apiGet<ExecutionListResponse>("/executions", {
    query: { status: "FAILED", limit: FAILED_ATTENTION_LIMIT },
    signal: options.signal,
    workspaceId: options.workspaceId,
  });
}
