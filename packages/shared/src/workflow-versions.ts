import { z } from "zod";

/**
 * Canonical Phase 10 Workflow Version Control & Graph Diff contracts.
 * Frontend-consumable, provider-independent, and strictly serializable.
 */
export const NODE_DIFF_STATUSES = ["ADDED", "REMOVED", "MODIFIED", "UNCHANGED"] as const;
export type NodeDiffStatus = (typeof NODE_DIFF_STATUSES)[number];

export const EDGE_DIFF_STATUSES = ["ADDED", "REMOVED", "MODIFIED", "UNCHANGED"] as const;
export type EdgeDiffStatus = (typeof EDGE_DIFF_STATUSES)[number];

export const FIELD_CHANGE_KINDS = ["ADDED", "REMOVED", "MODIFIED"] as const;
export type FieldChangeKind = (typeof FIELD_CHANGE_KINDS)[number];

export const compareVersionsQuerySchema = z
  .object({
    from: z.string().uuid("Parameter 'from' must be a valid version UUID."),
    to: z.string().uuid("Parameter 'to' must be a valid version UUID."),
  })
  .strict();

export type CompareVersionsQueryDto = z.infer<typeof compareVersionsQuerySchema>;

export const restoreVersionRequestSchema = z
  .object({
    expectedRevision: z.number().int().min(1),
    label: z.string().trim().min(1).max(120).optional(),
    reason: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict();

export type RestoreVersionRequestDto = z.infer<typeof restoreVersionRequestSchema>;

export interface SafeCreatorDto {
  id: string;
  displayName: string;
}

export interface WorkflowVersionSummaryDto {
  id: string;
  workflowId: string;
  versionNumber: number;
  label: string | null;
  changeDescription: string | null;
  source: string;
  restoredFromVersionId: string | null;
  snapshotName: string;
  graphHash: string;
  schemaVersion: string;
  createdById: string | null;
  createdBy: SafeCreatorDto | null;
  isActive: boolean;
  createdAt: string;
}

export interface WorkflowVersionDetailDto extends WorkflowVersionSummaryDto {
  graphJson: unknown;
}

export interface FieldDiffEntryDto {
  path: string;
  kind: FieldChangeKind;
  hasBefore: boolean;
  hasAfter: boolean;
  before: unknown;
  after: unknown;
  redacted: boolean;
}

export interface NodeDiffEntryDto {
  nodeId: string;
  status: Exclude<NodeDiffStatus, "UNCHANGED">;
  typeChanged: boolean;
  versionChanged: boolean;
  positionChanged: boolean;
  configChanged: boolean;
  metadataChanged: boolean;
  beforeType: string | null;
  afterType: string | null;
  beforeVersion: number | null;
  afterVersion: number | null;
  beforePosition: { x: number; y: number } | null;
  afterPosition: { x: number; y: number } | null;
  configChanges: FieldDiffEntryDto[];
  metadataChanges: FieldDiffEntryDto[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface EdgeDiffEntryDto {
  edgeId: string;
  status: Exclude<EdgeDiffStatus, "UNCHANGED">;
  changes: FieldDiffEntryDto[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface MetadataDiffEntryDto {
  field: string;
  kind: FieldChangeKind;
  hasBefore: boolean;
  hasAfter: boolean;
  before: unknown;
  after: unknown;
}

export interface WorkflowDiffSummaryDto {
  addedNodes: number;
  removedNodes: number;
  modifiedNodes: number;
  unchangedNodes: number;
  addedEdges: number;
  removedEdges: number;
  modifiedEdges: number;
  unchangedEdges: number;
  metadataChanges: number;
}

export interface WorkflowDiffResponseDto {
  workflowId: string;
  from: {
    versionId: string;
    versionNumber: number;
    graphHash: string;
    createdAt: string;
  };
  to: {
    versionId: string;
    versionNumber: number;
    graphHash: string;
    createdAt: string;
  };
  summary: WorkflowDiffSummaryDto;
  addedNodeIds: string[];
  removedNodeIds: string[];
  modifiedNodeIds: string[];
  addedEdgeIds: string[];
  removedEdgeIds: string[];
  modifiedEdgeIds: string[];
  nodes: {
    added: NodeDiffEntryDto[];
    removed: NodeDiffEntryDto[];
    modified: NodeDiffEntryDto[];
  };
  edges: {
    added: EdgeDiffEntryDto[];
    removed: EdgeDiffEntryDto[];
    modified: EdgeDiffEntryDto[];
  };
  metadataChanges: MetadataDiffEntryDto[];
  warnings: string[];
}

export interface RestoreVersionResponseDto {
  restoredFromVersionId: string;
  restoredFromVersionNumber: number;
  newVersion: WorkflowVersionDetailDto;
  workflow: {
    id: string;
    draftRevision: number;
    activeVersionId: string;
    latestVersionNumber: number;
    updatedAt: string;
  };
}
