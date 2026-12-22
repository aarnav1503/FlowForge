import type { WorkflowDefinitionV1 } from "@flowforge/workflow-schema";
import { apiPatch } from "@/lib/api-client";
import type { WorkflowDetail } from "@/features/workflows/types";

export function saveWorkflowDraft(
  workflowId: string,
  draftGraph: WorkflowDefinitionV1,
  expectedRevision: number,
  options: { workspaceId?: string; signal?: AbortSignal } = {},
): Promise<WorkflowDetail> {
  return apiPatch<WorkflowDetail>(
    `/workflows/${encodeURIComponent(workflowId)}`,
    {
      draftGraph,
      expectedRevision,
    },
    options,
  );
}
