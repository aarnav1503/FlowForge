import type {
  SafeCreatorDto,
  WorkflowDiffResponseDto,
  WorkflowVersionDetailDto,
  WorkflowVersionSummaryDto,
} from "@flowforge/shared";

export type {
  SafeCreatorDto,
  WorkflowDiffResponseDto,
  WorkflowVersionDetailDto,
  WorkflowVersionSummaryDto,
};

export interface WorkflowVersionListResponse {
  items: WorkflowVersionSummaryDto[];
  pageInfo: {
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export type VersionViewTab = "detail" | "compare";
export type CompareSubTab = "graph" | "changes" | "configuration";
export type ChangeFilterKind = "ALL" | "ADDED" | "MODIFIED" | "REMOVED";
