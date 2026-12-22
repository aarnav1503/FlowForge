import { apiGet, apiPost } from "@/lib/api-client";
import type {
  SimulationListResponse,
  SimulationRunDetailDto,
  SimulationRunSummaryDto,
  SimulationStartDto,
  SimulationStatus,
  WorkflowVersionListResponse,
} from "./types";

export function startSimulation(
  workflowId: string,
  payload: SimulationStartDto,
  options: { workspaceId?: string; signal?: AbortSignal } = {},
): Promise<SimulationRunDetailDto> {
  return apiPost<SimulationRunDetailDto>(
    `/workflows/${encodeURIComponent(workflowId)}/simulate`,
    payload,
    options,
  );
}

export function listWorkflowSimulations(
  workflowId: string,
  params: {
    limit?: number;
    cursor?: string;
    status?: SimulationStatus;
    workspaceId?: string;
    signal?: AbortSignal;
  } = {},
): Promise<SimulationListResponse> {
  return apiGet<SimulationListResponse>(
    `/workflows/${encodeURIComponent(workflowId)}/simulations`,
    {
      query: {
        limit: params.limit ?? 20,
        cursor: params.cursor,
        status: params.status,
      },
      workspaceId: params.workspaceId,
      signal: params.signal,
    },
  );
}

export function getSimulationById(
  simulationId: string,
  options: { workspaceId?: string; signal?: AbortSignal } = {},
): Promise<SimulationRunDetailDto> {
  return apiGet<SimulationRunDetailDto>(
    `/simulations/${encodeURIComponent(simulationId)}`,
    options,
  );
}

export function cancelSimulation(
  simulationId: string,
  options: { workspaceId?: string } = {},
): Promise<SimulationRunSummaryDto> {
  return apiPost<SimulationRunSummaryDto>(
    `/simulations/${encodeURIComponent(simulationId)}/cancel`,
    undefined,
    options,
  );
}

export function listWorkflowVersions(
  workflowId: string,
  options: { limit?: number; workspaceId?: string; signal?: AbortSignal } = {},
): Promise<WorkflowVersionListResponse> {
  return apiGet<WorkflowVersionListResponse>(
    `/workflows/${encodeURIComponent(workflowId)}/versions`,
    {
      query: { limit: options.limit ?? 50 },
      workspaceId: options.workspaceId,
      signal: options.signal,
    },
  );
}
