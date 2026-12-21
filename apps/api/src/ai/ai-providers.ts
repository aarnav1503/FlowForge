import type { ApiEnv } from "../env";
import {
  AiProviderError,
  type AiProviderGenerateRequest,
  type AiProviderGenerateResponse,
  type AiWorkflowProvider,
} from "./ai-provider.interface";

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_API_VERSION = "2023-06-01";

function mapHttpStatusToError(status: number, providerLabel: string): AiProviderError {
  if (status === 401 || status === 403) {
    return new AiProviderError(
      "AI_AUTH_FAILED",
      `AI provider (${providerLabel}) rejected server credentials.`,
      false,
    );
  }
  if (status === 429) {
    return new AiProviderError(
      "AI_RATE_LIMITED",
      `AI provider (${providerLabel}) rate limit exceeded. Please retry shortly.`,
      true,
    );
  }
  if (status === 408 || status === 504) {
    return new AiProviderError(
      "AI_TIMEOUT",
      `AI provider (${providerLabel}) request timed out.`,
      true,
    );
  }
  if (status >= 500) {
    return new AiProviderError(
      "AI_UNAVAILABLE",
      `AI provider (${providerLabel}) is temporarily unavailable.`,
      true,
    );
  }
  return new AiProviderError(
    "AI_INVALID_RESPONSE",
    `AI provider (${providerLabel}) rejected the generation request.`,
    false,
  );
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  providerLabel: string,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      // Never forward raw upstream error bodies (may echo sensitive info or vendor internals).
      throw mapHttpStatusToError(res.status, providerLabel);
    }
    try {
      return await res.json();
    } catch {
      throw new AiProviderError(
        "AI_INVALID_RESPONSE",
        `AI provider (${providerLabel}) returned non-JSON output.`,
        false,
      );
    }
  } catch (err) {
    if (err instanceof AiProviderError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new AiProviderError(
        "AI_TIMEOUT",
        `AI provider (${providerLabel}) request timed out after ${timeoutMs}ms.`,
        true,
      );
    }
    throw new AiProviderError(
      "AI_UNAVAILABLE",
      `AI provider (${providerLabel}) could not be reached.`,
      true,
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * OpenAI-compatible Chat Completions adapter.
 * Strictly zero tools / function-calling; requests JSON object output only.
 */
export class OpenAiCompatibleProvider implements AiWorkflowProvider {
  readonly kind = "openai_compatible" as const;
  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    public readonly model: string,
    baseUrl?: string,
  ) {
    this.baseUrl = (baseUrl ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "");
  }

  async generate(request: AiProviderGenerateRequest): Promise<AiProviderGenerateResponse> {
    const payload = await fetchJsonWithTimeout(
      `${this.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          max_tokens: request.maxOutputTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: request.systemPrompt },
            { role: "user", content: request.userPrompt },
          ],
        }),
      },
      request.timeoutMs,
      this.kind,
    );

    const content = (
      payload as { choices?: Array<{ message?: { content?: unknown } }> }
    )?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      throw new AiProviderError(
        "AI_INVALID_RESPONSE",
        "AI provider (openai_compatible) returned an empty completion.",
        false,
      );
    }

    return { rawText: content, provider: this.kind, model: this.model };
  }
}

/**
 * Anthropic Messages API adapter.
 * Strictly zero tools / function-calling; requests structured JSON text output only.
 */
export class AnthropicProvider implements AiWorkflowProvider {
  readonly kind = "anthropic" as const;
  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    public readonly model: string,
    baseUrl?: string,
  ) {
    this.baseUrl = (baseUrl ?? DEFAULT_ANTHROPIC_BASE_URL).replace(/\/+$/, "");
  }

  async generate(request: AiProviderGenerateRequest): Promise<AiProviderGenerateResponse> {
    const payload = await fetchJsonWithTimeout(
      `${this.baseUrl}/v1/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": ANTHROPIC_API_VERSION,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          max_tokens: request.maxOutputTokens,
          system: request.systemPrompt,
          messages: [{ role: "user", content: request.userPrompt }],
        }),
      },
      request.timeoutMs,
      this.kind,
    );

    const blocks = (payload as { content?: Array<{ type?: string; text?: unknown }> })?.content;
    const textBlock = Array.isArray(blocks)
      ? blocks.find((b) => b.type === "text" && typeof b.text === "string")
      : undefined;
    if (!textBlock || typeof textBlock.text !== "string" || textBlock.text.trim().length === 0) {
      throw new AiProviderError(
        "AI_INVALID_RESPONSE",
        "AI provider (anthropic) returned an empty completion.",
        false,
      );
    }

    return { rawText: textBlock.text, provider: this.kind, model: this.model };
  }
}

/**
 * Bounded retry helper: retries ONLY retryable provider failures (timeout, 429, 5xx, network).
 */
export async function invokeWithBoundedRetry(
  provider: AiWorkflowProvider,
  request: AiProviderGenerateRequest,
  maxRetries: number,
  backoffMs = 200,
): Promise<AiProviderGenerateResponse> {
  const attempts = Math.max(1, maxRetries + 1);
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await provider.generate(request);
    } catch (err) {
      lastError = err;
      const retryable = err instanceof AiProviderError && err.retryable;
      if (!retryable || attempt >= attempts) {
        throw err;
      }
      const delay = backoffMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

/**
 * Factory returning `null` safely when AI generation is disabled or unconfigured.
 * Guarantees the API starts cleanly without AI credentials.
 */
export function createConfiguredAiProvider(env: ApiEnv): AiWorkflowProvider | null {
  if (!env.AI_GENERATION_ENABLED || env.AI_PROVIDER === "none") {
    return null;
  }
  if (!env.AI_API_KEY || !env.AI_MODEL) {
    return null;
  }
  if (env.AI_PROVIDER === "openai_compatible") {
    return new OpenAiCompatibleProvider(env.AI_API_KEY, env.AI_MODEL, env.AI_BASE_URL);
  }
  if (env.AI_PROVIDER === "anthropic") {
    return new AnthropicProvider(env.AI_API_KEY, env.AI_MODEL, env.AI_BASE_URL);
  }
  return null;
}
