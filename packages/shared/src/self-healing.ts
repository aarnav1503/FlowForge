import { z } from "zod";
import { hasUnsafeObjectKeys } from "./simulation.js";

/**
 * Canonical Phase 9 Self-Healing Intelligence contracts.
 * Stateless diagnosis & human-reviewable repair proposals ONLY.
 * Never automatically modifies workflows, versions, or executions.
 */
export const SELF_HEALING_LIMITS = {
  maxLogs: 40,
  maxLogMessageLength: 500,
  maxNodeOutputBytes: 8 * 1024,
  maxUpstreamNodes: 12,
  maxAdditionalContextLength: 1_000,
  maxChanges: 50,
} as const;

export const FAILURE_CATEGORIES = [
  "CONFIGURATION_ERROR",
  "AUTHENTICATION_ERROR",
  "AUTHORIZATION_ERROR",
  "NETWORK_ERROR",
  "TIMEOUT",
  "RATE_LIMITED",
  "REMOTE_SERVER_ERROR",
  "INVALID_INPUT",
  "EXPRESSION_ERROR",
  "CONDITION_ERROR",
  "DATA_MAPPING_ERROR",
  "DEPENDENCY_FAILURE",
  "EXECUTION_INTERRUPTED",
  "UNKNOWN",
] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export const DIAGNOSIS_CONFIDENCE_LEVELS = ["HIGH", "MEDIUM", "LOW"] as const;
export type DiagnosisConfidence = (typeof DIAGNOSIS_CONFIDENCE_LEVELS)[number];

export const DIAGNOSIS_RESULT_STATES = [
  "REPAIR_PROPOSED",
  "NO_WORKFLOW_REPAIR_RECOMMENDED",
  "INSUFFICIENT_EVIDENCE",
] as const;
export type DiagnosisResultState = (typeof DIAGNOSIS_RESULT_STATES)[number];

export const REPAIR_CHANGE_TYPES = [
  "UPDATE_NODE_CONFIG",
  "ADD_NODE",
  "REMOVE_NODE",
  "ADD_EDGE",
  "REMOVE_EDGE",
  "UPDATE_EDGE",
] as const;
export type RepairChangeType = (typeof REPAIR_CHANGE_TYPES)[number];

export const diagnoseExecutionRequestSchema = z
  .object({
    includeRepairProposal: z.boolean().default(true),
    focusNodeId: z.string().trim().min(1).max(64).optional(),
    additionalContext: z
      .string()
      .trim()
      .max(SELF_HEALING_LIMITS.maxAdditionalContextLength)
      .optional(),
  })
  .strict()
  .default({ includeRepairProposal: true });

export type DiagnoseExecutionRequestDto = z.infer<typeof diagnoseExecutionRequestSchema>;

export const selfHealingEvidenceRefSchema = z
  .object({
    kind: z.enum(["execution", "node_execution", "execution_log", "error", "config"]),
    executionId: z.string().uuid().optional(),
    nodeExecutionId: z.string().uuid().optional(),
    nodeId: z.string().max(64).optional(),
    logId: z.string().uuid().optional(),
    errorCategory: z.enum(FAILURE_CATEGORIES).optional(),
    timestamp: z.string().optional(),
    detail: z.string().max(300).optional(),
  })
  .strict();

export type SelfHealingEvidenceRef = z.infer<typeof selfHealingEvidenceRefSchema>;

export const selfHealingChangeSchema = z
  .object({
    type: z.enum(REPAIR_CHANGE_TYPES),
    targetNodeId: z.string().trim().min(1).max(64).optional(),
    targetEdgeId: z.string().trim().min(1).max(64).optional(),
    field: z.string().trim().min(1).max(128).optional(),
    originalValue: z.unknown().optional(),
    proposedValue: z.unknown().optional(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export type SelfHealingChangeDto = z.infer<typeof selfHealingChangeSchema>;

export const selfHealingRequiredInputSchema = z
  .object({
    nodeId: z.string().trim().min(1).max(64),
    field: z.string().trim().min(1).max(128),
    reason: z.string().trim().min(1).max(500),
    requiredBeforeApply: z.boolean().default(true),
  })
  .strict();

export type SelfHealingRequiredInputDto = z.infer<typeof selfHealingRequiredInputSchema>;

/**
 * Strict raw schema validating untrusted AI diagnosis + optional repair output.
 * Rejects prototype-pollution keys on raw input prior to Zod cloning.
 */
export const selfHealingRawProviderResponseSchema = z
  .unknown()
  .refine(
    (val): val is Record<string, unknown> =>
      val !== null && typeof val === "object" && !Array.isArray(val),
    "Provider diagnosis output must be a JSON object.",
  )
  .refine(
    (val) => !hasUnsafeObjectKeys(val),
    "Provider diagnosis output contains forbidden prototype keys.",
  )
  .pipe(
    z
      .object({
        resultState: z.enum(DIAGNOSIS_RESULT_STATES),
        diagnosis: z
          .object({
            failureCategory: z.enum(FAILURE_CATEGORIES),
            summary: z.string().trim().min(1).max(500),
            detailedExplanation: z.string().trim().min(1).max(4_000),
            probableRootCause: z.string().trim().min(1).max(1_000),
            confidence: z.enum(DIAGNOSIS_CONFIDENCE_LEVELS),
            discrepancyNote: z.string().trim().max(500).optional(),
            evidenceRefs: z.array(selfHealingEvidenceRefSchema).max(50).default([]),
            alternativeCauses: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
            missingInformation: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
            fixableViaWorkflowChange: z.boolean(),
          })
          .strict(),
        repairProposal: z
          .object({
            summary: z.string().trim().min(1).max(500),
            proposedGraph: z
              .object({
                schemaVersion: z.literal("1.0").default("1.0"),
                nodes: z.array(z.unknown()),
                edges: z.array(z.unknown()),
              })
              .strict(),
            changes: z.array(selfHealingChangeSchema).max(SELF_HEALING_LIMITS.maxChanges).default([]),
            assumptions: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
            requiredInputs: z.array(selfHealingRequiredInputSchema).max(50).default([]),
            risks: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
            warnings: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
          })
          .strict()
          .nullable()
          .optional(),
      })
      .strict(),
  );

export type SelfHealingRawProviderResponse = z.infer<typeof selfHealingRawProviderResponseSchema>;

export interface DeterministicClassificationDto {
  category: FailureCategory;
  confidence: DiagnosisConfidence;
  isLikelyWorkflowFixable: boolean;
  rationale: string;
}

export interface SelfHealingDiagnosisDto {
  failureCategory: FailureCategory;
  summary: string;
  detailedExplanation: string;
  probableRootCause: string;
  confidence: DiagnosisConfidence;
  discrepancyNote: string | null;
  evidenceRefs: SelfHealingEvidenceRef[];
  alternativeCauses: string[];
  missingInformation: string[];
  fixableViaWorkflowChange: boolean;
}

export interface SelfHealingRepairValidationIssueDto {
  code: string;
  severity: "error" | "warning";
  message: string;
  nodeId?: string;
  edgeId?: string;
  path?: string;
}

export interface SelfHealingRepairProposalDto {
  proposalId: string;
  workflowId: string;
  workflowVersionId: string;
  executionId: string;
  summary: string;
  proposedGraph: {
    schemaVersion: "1.0";
    nodes: Array<Record<string, unknown>>;
    edges: Array<Record<string, unknown>>;
  };
  changes: SelfHealingChangeDto[];
  affectedNodeIds: string[];
  addedNodeIds: string[];
  removedNodeIds: string[];
  updatedEdgeIds: string[];
  assumptions: string[];
  requiredInputs: SelfHealingRequiredInputDto[];
  risks: string[];
  warnings: string[];
  validation: {
    valid: boolean;
    errors: SelfHealingRepairValidationIssueDto[];
    warnings: SelfHealingRepairValidationIssueDto[];
  };
}

export interface SelfHealingResponseDto {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  failedNodeId: string | null;
  resultState: DiagnosisResultState;
  staleVersionWarning: {
    isStale: boolean;
    executionVersionNumber: number;
    latestVersionNumber: number;
    message: string | null;
  };
  deterministicClassification: DeterministicClassificationDto;
  diagnosis: SelfHealingDiagnosisDto;
  repairProposal: SelfHealingRepairProposalDto | null;
  evidenceSummary: {
    logCount: number;
    truncatedOutputs: boolean;
    missingLogs: boolean;
    upstreamNodeCount: number;
  };
  provider: {
    name: "openai_compatible" | "anthropic";
    model: string;
  };
  diagnosedAt: string;
}
