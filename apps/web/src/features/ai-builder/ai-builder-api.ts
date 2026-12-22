import { apiPost } from "@/lib/api-client";
import type { WorkflowDetail } from "@/features/workflows/types";
import type { AiGenerationRequestDto, AiWorkflowProposalDto } from "./types";

interface RequestOpts {
  workspaceId?: string;
  signal?: AbortSignal;
}

/**
 * Calls the stateless Phase 8 AI workflow generation endpoint (`POST /api/v1/ai/workflows/generate`).
 * Never persists, publishes, or executes a workflow.
 */
export function generateWorkflowProposal(
  request: AiGenerationRequestDto,
  opts: RequestOpts = {},
): Promise<AiWorkflowProposalDto> {
  return apiPost<AiWorkflowProposalDto>("/ai/workflows/generate", request, opts);
}

/**
 * Transfers an inspected AI proposal into a new DRAFT workflow atomically via
 * `POST /api/v1/workflows`. Never activates or executes the created workflow.
 */
export function createDraftWorkflowFromProposal(
  proposal: AiWorkflowProposalDto,
  opts: { name?: string; workspaceId?: string } = {},
): Promise<WorkflowDetail> {
  const name = (opts.name ?? proposal.suggestedName).trim() || "AI Generated Workflow";
  return apiPost<WorkflowDetail>(
    "/workflows",
    {
      name: name.slice(0, 160),
      description: proposal.description.trim().slice(0, 2000) || null,
      draftGraph: proposal.graph,
    },
    { workspaceId: opts.workspaceId },
  );
}
