export type WorkflowStatus = "DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED";
export type EditableWorkflowStatus = "DRAFT" | "PAUSED" | "ARCHIVED";
export type WorkflowStatusFilter = "ALL" | WorkflowStatus;
export type WorkflowSortOption = "updated_desc" | "name_asc" | "name_desc";

export interface PageInfo {
  hasMore: boolean;
  nextCursor: string | null;
}

export interface WorkflowSummary {
  id: string;
  workspaceId: string;
  createdById: string;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  schemaVersion: string;
  draftRevision: number;
  activeVersionId: string | null;
  latestVersionNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDetail extends WorkflowSummary {
  draftGraph: {
    nodes?: unknown[];
    edges?: unknown[];
    [key: string]: unknown;
  };
}

export interface WorkflowListResponse {
  items: WorkflowSummary[];
  pageInfo: PageInfo;
}

export interface CreateWorkflowInput {
  name: string;
  description?: string | null;
}

export interface UpdateWorkflowInput {
  name?: string;
  description?: string | null;
  status?: EditableWorkflowStatus;
  expectedRevision: number;
}
