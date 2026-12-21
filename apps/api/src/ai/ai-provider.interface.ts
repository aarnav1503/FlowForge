import type { AiProviderKind } from "@flowforge/shared";

export type AiProviderErrorCode =
  | "AI_NOT_CONFIGURED"
  | "AI_TIMEOUT"
  | "AI_RATE_LIMITED"
  | "AI_UNAVAILABLE"
  | "AI_AUTH_FAILED"
  | "AI_INVALID_RESPONSE";

export class AiProviderError extends Error {
  constructor(
    public readonly code: AiProviderErrorCode,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export interface AiProviderGenerateRequest {
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  timeoutMs: number;
}

export interface AiProviderGenerateResponse {
  rawText: string;
  provider: Exclude<AiProviderKind, "none">;
  model: string;
}

export interface AiWorkflowProvider {
  readonly kind: Exclude<AiProviderKind, "none">;
  readonly model: string;
  generate(request: AiProviderGenerateRequest): Promise<AiProviderGenerateResponse>;
}

export const AI_WORKFLOW_PROVIDER = Symbol("AI_WORKFLOW_PROVIDER");
