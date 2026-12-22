import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import type {
  CreateWorkflowInput,
  UpdateWorkflowInput,
  WorkflowDetail,
  WorkflowListResponse,
  WorkflowStatus,
} from "./types";

export const WORKFLOWS_PAGE_SIZE = 20;

export interface ListWorkflowsParams {
  limit?: number;
  cursor?: string;
  search?: string;
  status?: WorkflowStatus;
  workspaceId?: string;
  signal?: AbortSignal;
}

export function listWorkflows(params: ListWorkflowsParams = {}): Promise<WorkflowListResponse> {
  return apiGet<WorkflowListResponse>("/workflows", {
    query: {
      limit: params.limit ?? WORKFLOWS_PAGE_SIZE,
      cursor: params.cursor,
      search: params.search?.trim() || undefined,
      status: params.status,
    },
    workspaceId: params.workspaceId,
    signal: params.signal,
  });
}

export function getWorkflowById(
  id: string,
  options: { workspaceId?: string; signal?: AbortSignal } = {},
): Promise<WorkflowDetail> {
  return apiGet<WorkflowDetail>(`/workflows/${encodeURIComponent(id)}`, options);
}

export function createWorkflow(
  input: CreateWorkflowInput,
  options: { workspaceId?: string } = {},
): Promise<WorkflowDetail> {
  const payload: CreateWorkflowInput = {
    name: input.name.trim(),
    ...(input.description !== undefined ? { description: input.description } : {}),
  };
  return apiPost<WorkflowDetail>("/workflows", payload, options);
}

export function updateWorkflow(
  id: string,
  input: UpdateWorkflowInput,
  options: { workspaceId?: string } = {},
): Promise<WorkflowDetail> {
  return apiPatch<WorkflowDetail>(`/workflows/${encodeURIComponent(id)}`, input, options);
}

export function deleteWorkflow(
  id: string,
  options: { workspaceId?: string } = {},
): Promise<void> {
  return apiDelete(`/workflows/${encodeURIComponent(id)}`, options);
}
