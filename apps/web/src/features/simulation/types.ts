import type {
  SimulationHttpFixtureInput,
  SimulationNodeResultDto,
  SimulationNodeStatus,
  SimulationOptionsInput,
  SimulationRunDetailDto,
  SimulationRunSummaryDto,
  SimulationStartDto,
  SimulationStatus,
  SimulationTraceEvent,
  SimulationTraceEventType,
  SimulationWarningDto,
} from "@flowforge/shared";

export type {
  SimulationHttpFixtureInput,
  SimulationNodeResultDto,
  SimulationNodeStatus,
  SimulationOptionsInput,
  SimulationRunDetailDto,
  SimulationRunSummaryDto,
  SimulationStartDto,
  SimulationStatus,
  SimulationTraceEvent,
  SimulationTraceEventType,
  SimulationWarningDto,
};

export interface WorkflowVersionSummary {
  id: string;
  workflowId: string;
  versionNumber: number;
  label: string | null;
  changeDescription: string | null;
  source: string;
  snapshotName: string;
  graphHash: string;
  schemaVersion: string;
  createdAt: string;
  isActive: boolean;
}

export interface WorkflowVersionListResponse {
  items: WorkflowVersionSummary[];
  pageInfo: {
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export interface SimulationListResponse {
  items: SimulationRunSummaryDto[];
  pageInfo: {
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export type EditorMode = "design" | "simulate" | "runs";

export function isTerminalSimulationStatus(status: SimulationStatus): boolean {
  return status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";
}
