import { z } from "zod";
import { WORKFLOW_LIMITS } from "@flowforge/shared";
import type { NodeManifest } from "../manifest.js";

const ALLOWED_URL_PATTERN = /^(\{\{.+\}\}|https?:\/\/)/i;

export const httpRequestConfigSchema = z
  .object({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    url: z
      .string()
      .trim()
      .max(2048)
      .refine(
        (value) => value === "" || ALLOWED_URL_PATTERN.test(value),
        "URL must start with http://, https://, or a template expression.",
      )
      .default(""),
    headers: z.record(z.string().max(1024)).default({}),
    queryParams: z.record(z.string().max(1024)).default({}),
    bodyType: z.enum(["none", "json", "text", "form"]).default("none"),
    body: z.unknown().optional(),
    failOnHttpError: z.boolean().default(true),
    followRedirects: z.boolean().default(true),
    maxRedirects: z.number().int().min(0).max(WORKFLOW_LIMITS.maxHttpRedirects).default(5),
    timeoutMs: z
      .number()
      .int()
      .min(100)
      .max(WORKFLOW_LIMITS.maxHttpTimeoutMs)
      .default(WORKFLOW_LIMITS.defaultHttpTimeoutMs),
    allowUnsafeRetry: z.boolean().default(false),
  })
  .strict();

export type HttpRequestConfig = z.infer<typeof httpRequestConfigSchema>;

export const httpRequestManifest: NodeManifest<HttpRequestConfig> = {
  type: "http_request",
  version: 1,
  displayName: "HTTP Request",
  description: "Calls an external HTTP/HTTPS endpoint with timeout, SSRF, and retry metadata.",
  category: "network",
  icon: "globe",
  isTrigger: false,
  inputs: [
    {
      id: "input",
      label: "Input",
      dataType: "json",
      required: false,
      multiple: true,
    },
  ],
  outputs: [
    {
      id: "output",
      label: "Response",
      dataType: "http_response",
      multiple: true,
      description: "Emits `{ status, statusText, headers (sanitized), body, durationMs, byteLength }`.",
    },
  ],
  configSchema: httpRequestConfigSchema,
  defaultConfig: {
    method: "GET",
    url: "",
    headers: {},
    queryParams: {},
    bodyType: "none",
    failOnHttpError: true,
    followRedirects: true,
    maxRedirects: 5,
    timeoutMs: WORKFLOW_LIMITS.defaultHttpTimeoutMs,
    allowUnsafeRetry: false,
  },
  defaultTimeoutMs: WORKFLOW_LIMITS.defaultHttpTimeoutMs,
  maxTimeoutMs: WORKFLOW_LIMITS.maxHttpTimeoutMs,
  defaultRetryPolicy: {
    maxAttempts: 1,
    backoffMs: 1_000,
    backoffStrategy: "exponential",
    idempotentByDefault: false,
  },
  sideEffectClass: "external_write",
  simulationPolicy: "mock_required",
  credentialSlots: [
    {
      slot: "auth",
      label: "Authentication",
      allowedTypes: ["bearer_token", "api_key", "basic_auth"],
      required: false,
    },
  ],
  documentation: {
    summary: "Performs outbound HTTP/HTTPS requests during live execution (mocked in simulation).",
    usageNotes:
      "Localhost, private IP ranges, and metadata endpoints are blocked by runtime SSRF protections. Non-idempotent methods do not auto-retry unless allowUnsafeRetry is explicitly enabled.",
    examples: [
      {
        title: "GET JSON status endpoint",
        config: {
          method: "GET",
          url: "https://api.example.com/v1/status",
          headers: {},
          queryParams: {},
          bodyType: "none",
          failOnHttpError: true,
          followRedirects: true,
          maxRedirects: 5,
          timeoutMs: 30000,
          allowUnsafeRetry: false,
        },
      },
    ],
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
