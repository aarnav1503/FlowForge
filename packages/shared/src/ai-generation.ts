import { z } from "zod";
import { hasUnsafeObjectKeys } from "./simulation.js";

/**
 * Canonical Phase 8 AI workflow generation contracts.
 * Stateless draft proposal only — never persisted, published, or executed automatically.
 */
export const AI_GENERATION_LIMITS = {
  minDescriptionLength: 10,
  maxDescriptionLength: 4_000,
  maxClarifications: 5,
  maxClarificationLength: 500,
  defaultTimeoutMs: 30_000,
  maxTimeoutMs: 120_000,
  defaultMaxOutputTokens: 4_096,
  maxOutputTokensCap: 16_384,
  defaultMaxRetries: 2,
  maxRetriesCap: 3,
  defaultRateLimitPerMin: 10,
} as const;

export const AI_PROVIDERS = ["none", "openai_compatible", "anthropic"] as const;
export type AiProviderKind = (typeof AI_PROVIDERS)[number];

export const aiGenerationRequestSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(
        AI_GENERATION_LIMITS.minDescriptionLength,
        `Description must be at least ${AI_GENERATION_LIMITS.minDescriptionLength} characters.`,
      )
      .max(
        AI_GENERATION_LIMITS.maxDescriptionLength,
        `Description must not exceed ${AI_GENERATION_LIMITS.maxDescriptionLength} characters.`,
      ),
    clarifications: z
      .array(z.string().trim().min(1).max(AI_GENERATION_LIMITS.maxClarificationLength))
      .max(AI_GENERATION_LIMITS.maxClarifications)
      .default([]),
    preferences: z
      .object({
        preferredTriggerType: z.enum(["manual_trigger", "webhook_trigger"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AiGenerationRequestDto = z.infer<typeof aiGenerationRequestSchema>;

export const aiNodeExplanationSchema = z
  .object({
    nodeId: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const aiRequiredInputSchema = z
  .object({
    nodeId: z.string().trim().min(1).max(64),
    field: z.string().trim().min(1).max(128),
    reason: z.string().trim().min(1).max(500),
    requiredBeforeExecution: z.boolean().default(true),
  })
  .strict();

/**
 * Strict schema validating raw JSON returned by an AI provider before canonical
 * workflow-schema and NodeManifestRegistry validation.
 * Rejects prototype-pollution keys on raw input prior to Zod object cloning.
 */
export const aiProviderRawProposalSchema = z
  .unknown()
  .refine(
    (val): val is Record<string, unknown> =>
      val !== null && typeof val === "object" && !Array.isArray(val),
    "Provider output must be a JSON object.",
  )
  .refine(
    (val) => !hasUnsafeObjectKeys(val),
    "Provider output contains forbidden prototype keys.",
  )
  .pipe(
    z
      .object({
        suggestedName: z.string().trim().min(1).max(160).optional(),
        graph: z
          .object({
            schemaVersion: z.literal("1.0").default("1.0"),
            nodes: z.array(z.unknown()),
            edges: z.array(z.unknown()),
          })
          .strict(),
        explanation: z.string().trim().min(1).max(4_000),
        nodeExplanations: z.array(aiNodeExplanationSchema).max(100).default([]),
        assumptions: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
        warnings: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
        requiredInputs: z.array(aiRequiredInputSchema).max(100).default([]),
      })
      .strict(),
  );

export type AiProviderRawProposal = z.infer<typeof aiProviderRawProposalSchema>;

export interface AiValidationIssueDto {
  code: string;
  severity: "error" | "warning";
  message: string;
  nodeId?: string;
  edgeId?: string;
  path?: string;
}

export interface AiWorkflowProposalDto {
  proposalId: string;
  suggestedName: string;
  description: string;
  graph: {
    schemaVersion: "1.0";
    nodes: Array<Record<string, unknown>>;
    edges: Array<Record<string, unknown>>;
  };
  explanation: string;
  nodeExplanations: Array<{ nodeId: string; reason: string }>;
  assumptions: string[];
  warnings: string[];
  requiredInputs: Array<{
    nodeId: string;
    field: string;
    reason: string;
    requiredBeforeExecution: boolean;
  }>;
  validation: {
    valid: boolean;
    errors: AiValidationIssueDto[];
    warnings: AiValidationIssueDto[];
  };
  provider: {
    name: Exclude<AiProviderKind, "none">;
    model: string;
  };
  generatedAt: string;
}
