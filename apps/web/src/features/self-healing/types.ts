import {
  DIAGNOSIS_CONFIDENCE_LEVELS,
  DIAGNOSIS_RESULT_STATES,
  FAILURE_CATEGORIES,
  REPAIR_CHANGE_TYPES,
  SELF_HEALING_LIMITS,
  type DeterministicClassificationDto,
  type DiagnoseExecutionRequestDto,
  type DiagnosisConfidence,
  type DiagnosisResultState,
  type FailureCategory,
  type RepairChangeType,
  type SelfHealingChangeDto,
  type SelfHealingDiagnosisDto,
  type SelfHealingEvidenceRef,
  type SelfHealingRepairProposalDto,
  type SelfHealingRepairValidationIssueDto,
  type SelfHealingRequiredInputDto,
  type SelfHealingResponseDto,
} from "@flowforge/shared";

export {
  DIAGNOSIS_CONFIDENCE_LEVELS,
  DIAGNOSIS_RESULT_STATES,
  FAILURE_CATEGORIES,
  REPAIR_CHANGE_TYPES,
  SELF_HEALING_LIMITS,
  type DeterministicClassificationDto,
  type DiagnoseExecutionRequestDto,
  type DiagnosisConfidence,
  type DiagnosisResultState,
  type FailureCategory,
  type RepairChangeType,
  type SelfHealingChangeDto,
  type SelfHealingDiagnosisDto,
  type SelfHealingEvidenceRef,
  type SelfHealingRepairProposalDto,
  type SelfHealingRepairValidationIssueDto,
  type SelfHealingRequiredInputDto,
  type SelfHealingResponseDto,
};

export type DiagnosisPhase =
  | "idle"
  | "diagnosing"
  | "completed"
  | "no_repair"
  | "insufficient_evidence"
  | "invalid"
  | "not_eligible"
  | "rate_limited"
  | "provider_unavailable"
  | "error";

export interface DiagnosisErrorState {
  phase: Exclude<
    DiagnosisPhase,
    "idle" | "diagnosing" | "completed" | "no_repair" | "insufficient_evidence"
  >;
  code: string;
  title: string;
  message: string;
}

export interface WorkflowVersionDetailDto {
  id: string;
  workflowId: string;
  versionNumber: number;
  snapshotName: string;
  graphJson: {
    schemaVersion?: string;
    nodes?: unknown[];
    edges?: unknown[];
  };
  graphHash: string;
  createdAt: string;
}
