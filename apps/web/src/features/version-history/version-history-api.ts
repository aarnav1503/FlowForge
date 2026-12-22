import { apiGet } from "@/lib/api-client";
import type {
  WorkflowDiffResponseDto,
  WorkflowVersionDetailDto,
  WorkflowVersionListResponse,
} from "./types";

interface RequestOpts {
  workspaceId?: string;
  signal?: AbortSignal;
}

export const VERSIONS_PAGE_SIZE = 25;

/**
 * Lists immutable snapshots for a workflow ordered by `versionNumber DESC`.
 * Read-only — never mutates drafts or historical snapshots.
 */
export function listWorkflowVersionHistory(
  workflowId: string,
  params: { limit?: number; cursor?: string } = {},
  opts: RequestOpts = {},
): Promise<WorkflowVersionListResponse> {
  return apiGet<WorkflowVersionListResponse>(
    `/workflows/${encodeURIComponent(workflowId)}/versions`,
    {
      ...opts,
      query: {
        limit: params.limit ?? VERSIONS_PAGE_SIZE,
        cursor: params.cursor,
      },
    },
  );
}

/**
 * Fetches a single immutable workflow version snapshot including `graphJson`.
 */
export function getWorkflowVersionSnapshot(
  workflowId: string,
  versionId: string,
  opts: RequestOpts = {},
): Promise<WorkflowVersionDetailDto> {
  return apiGet<WorkflowVersionDetailDto>(
    `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}`,
    opts,
  );
}

/**
 * Calls the authoritative backend version-comparison endpoint:
 * `GET /workflows/:workflowId/versions/compare?from=<uuid>&to=<uuid>`.
 * Read-only — never mutates drafts or historical snapshots.
 */
export function compareWorkflowVersions(
  workflowId: string,
  fromVersionId: string,
  toVersionId: string,
  opts: RequestOpts = {},
): Promise<WorkflowDiffResponseDto> {
  return apiGet<WorkflowDiffResponseDto>(
    `/workflows/${encodeURIComponent(workflowId)}/versions/compare`,
    {
      ...opts,
      query: {
        from: fromVersionId,
        to: toVersionId,
      },
    },
  );
}
