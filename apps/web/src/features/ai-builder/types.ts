import {
  AI_GENERATION_LIMITS,
  AI_PROVIDERS,
  type AiGenerationRequestDto,
  type AiProviderKind,
  type AiValidationIssueDto,
  type AiWorkflowProposalDto,
} from "@flowforge/shared";

export {
  AI_GENERATION_LIMITS,
  AI_PROVIDERS,
  type AiGenerationRequestDto,
  type AiProviderKind,
  type AiValidationIssueDto,
  type AiWorkflowProposalDto,
};

export type PreferredTriggerType = "auto" | "manual_trigger" | "webhook_trigger";

export type AiGenerationPhase =
  | "idle"
  | "generating"
  | "completed"
  | "provider_unavailable"
  | "invalid_proposal"
  | "error";

export interface ProposalValidationSummary {
  valid: boolean;
  errors: AiValidationIssueDto[];
  warnings: AiValidationIssueDto[];
}

export interface AiGenerationFailure {
  phase: Exclude<AiGenerationPhase, "idle" | "generating" | "completed">;
  code: string;
  title: string;
  message: string;
  promptSnippet: string;
  validation?: ProposalValidationSummary;
  schemaIssues?: Array<{ path: string; message: string }>;
}
