import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiEnv } from "../env";
import { AiProviderError, type AiWorkflowProvider } from "./ai-provider.interface";
import {
  AnthropicProvider,
  createConfiguredAiProvider,
  invokeWithBoundedRetry,
  OpenAiCompatibleProvider,
} from "./ai-providers";

describe("Phase 8 AI Providers & Bounded Retry (Unit)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null safely when AI generation is disabled or missing credentials/model", () => {
    const base = {
      AI_GENERATION_ENABLED: false,
      AI_PROVIDER: "none",
      AI_API_KEY: undefined,
      AI_MODEL: undefined,
    } as ApiEnv;
    expect(createConfiguredAiProvider(base)).toBeNull();
    expect(
      createConfiguredAiProvider({
        ...base,
        AI_GENERATION_ENABLED: true,
        AI_PROVIDER: "openai_compatible",
      }),
    ).toBeNull();
    expect(
      createConfiguredAiProvider({
        ...base,
        AI_GENERATION_ENABLED: true,
        AI_PROVIDER: "openai_compatible",
        AI_API_KEY: "sk-test",
        AI_MODEL: "test-model",
      }),
    ).toBeInstanceOf(OpenAiCompatibleProvider);
    expect(
      createConfiguredAiProvider({
        ...base,
        AI_GENERATION_ENABLED: true,
        AI_PROVIDER: "anthropic",
        AI_API_KEY: "sk-ant-test",
        AI_MODEL: "claude-test",
      }),
    ).toBeInstanceOf(AnthropicProvider);
  });

  it("handles successful OpenAI-compatible and Anthropic responses without tools/function calling", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), {
        status: 200,
      }),
    );

    const openai = new OpenAiCompatibleProvider("sk-secret-key", "model-x", "https://mock.ai/v1");
    const res1 = await openai.generate({
      systemPrompt: "sys",
      userPrompt: "usr",
      maxOutputTokens: 512,
      timeoutMs: 5000,
    });
    expect(res1).toEqual({
      rawText: '{"ok":true}',
      provider: "openai_compatible",
      model: "model-x",
    });
    const sentBody1 = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(sentBody1.tools).toBeUndefined();
    expect(sentBody1.response_format).toEqual({ type: "json_object" });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ content: [{ type: "text", text: '{"ok":true}' }] }), {
        status: 200,
      }),
    );
    const anthropic = new AnthropicProvider("sk-ant-secret", "model-a", "https://mock.ant");
    const res2 = await anthropic.generate({
      systemPrompt: "sys",
      userPrompt: "usr",
      maxOutputTokens: 512,
      timeoutMs: 5000,
    });
    expect(res2).toEqual({
      rawText: '{"ok":true}',
      provider: "anthropic",
      model: "model-a",
    });
    const sentBody2 = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
    expect(sentBody2.tools).toBeUndefined();
  });

  it("sanitizes upstream error bodies and maps 429, 503, 401, empty, and timeout errors properly", async () => {
    const secret = "sk-super-secret-leak-check";
    const provider = new OpenAiCompatibleProvider(secret, "model-x", "https://mock.ai/v1");

    // 401 error body echoes secret — must never leak!
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(`Invalid key ${secret}`, { status: 401 }),
    );
    await expect(
      provider.generate({ systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 1000 }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof AiProviderError &&
        err.code === "AI_AUTH_FAILED" &&
        !err.retryable &&
        !err.message.includes(secret)
      );
    });

    // 429 rate limited -> retryable
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("slow down", { status: 429 }));
    await expect(
      provider.generate({ systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "AI_RATE_LIMITED", retryable: true });

    // 503 unavailable -> retryable
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("down", { status: 503 }));
    await expect(
      provider.generate({ systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "AI_UNAVAILABLE", retryable: true });

    // Non-JSON response -> AI_INVALID_RESPONSE
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("not-json", { status: 200 }));
    await expect(
      provider.generate({ systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "AI_INVALID_RESPONSE", retryable: false });

    // Timeout (AbortError) -> retryable AI_TIMEOUT
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      Object.assign(new Error("aborted"), { name: "AbortError" }),
    );
    await expect(
      provider.generate({ systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 50 }),
    ).rejects.toMatchObject({ code: "AI_TIMEOUT", retryable: true });
  });

  it("retries ONLY retryable failures strictly within maxRetries bound", async () => {
    let calls = 0;
    const flaky: AiWorkflowProvider = {
      kind: "openai_compatible",
      model: "mock-m",
      async generate() {
        calls += 1;
        if (calls < 3) throw new AiProviderError("AI_RATE_LIMITED", "rate limited", true);
        return { rawText: '{"ok":true}', provider: "openai_compatible", model: "mock-m" };
      },
    };
    const res = await invokeWithBoundedRetry(
      flaky,
      { systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 1000 },
      2,
      1,
    );
    expect(calls).toBe(3);
    expect(res.rawText).toBe('{"ok":true}');

    let nonRetryCalls = 0;
    const authFail: AiWorkflowProvider = {
      kind: "openai_compatible",
      model: "mock-m",
      async generate() {
        nonRetryCalls += 1;
        throw new AiProviderError("AI_AUTH_FAILED", "bad key", false);
      },
    };
    await expect(
      invokeWithBoundedRetry(
        authFail,
        { systemPrompt: "s", userPrompt: "u", maxOutputTokens: 100, timeoutMs: 1000 },
        3,
        1,
      ),
    ).rejects.toMatchObject({ code: "AI_AUTH_FAILED" });
    expect(nonRetryCalls).toBe(1);
  });
});
