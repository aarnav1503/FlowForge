import { apiGet, apiPost } from "@/lib/api-client";
import type {
  DiagnoseExecutionRequestDto,
  SelfHealingResponseDto,
  WorkflowVersionDetailDto,
} from "./types";

interface RequestOpts {
  workspaceId?: string;
  signal?: AbortSignal;
}

/**
 * Invokes the stateless Phase 9 self-healing diagnosis endpoint:
 * `POST /api/v1/ai/executions/:executionId/diagnose`.
 *
 * NEVER modifies workflows, versions, or executions.
 */
export function diagnoseExecution(
  executionId: string,
  body: DiagnoseExecutionRequestDto,
  opts: RequestOpts = {},
): Promise<SelfHealingResponseDto> {
  return apiPost<SelfHealingResponseDto>(
    `/ai/executions/${encodeURIComponent(executionId)}/diagnose`,
    body,
    opts,
  );
}

/**
 * Retrieves the exact immutable WorkflowVersion snapshot used by the failed
 * execution so repair diffs compare against the true baseline graph.
 */
export function getExecutionWorkflowVersion(
  workflowId: string,
  versionId: string,
  opts: RequestOpts = {},
): Promise<WorkflowVersionDetailDto> {
  return apiGet<WorkflowVersionDetailDto>(
    `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}`,
    opts,
  );
}
