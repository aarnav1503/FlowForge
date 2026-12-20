import { z } from "zod";
import type { NodeManifest } from "../manifest.js";

export const webhookTriggerConfigSchema = z
  .object({
    expectedMethod: z.enum(["POST", "PUT", "GET"]).default("POST"),
    authMode: z.enum(["hmac_sha256", "header_token", "url_secret"]).default("hmac_sha256"),
    signatureHeader: z.string().trim().min(1).max(64).default("x-flowforge-signature"),
    idempotencyHeader: z.string().trim().min(1).max(64).default("idempotency-key"),
    dedupWindowSeconds: z.number().int().min(60).max(604_800).default(86_400),
  })
  .strict();

export type WebhookTriggerConfig = z.infer<typeof webhookTriggerConfigSchema>;

export const webhookTriggerManifest: NodeManifest<WebhookTriggerConfig> = {
  type: "webhook_trigger",
  version: 1,
  displayName: "Webhook Trigger",
  description: "Defines an incoming HTTP webhook trigger contract for starting a workflow.",
  category: "trigger",
  icon: "webhook",
  isTrigger: true,
  inputs: [],
  outputs: [
    {
      id: "output",
      label: "Payload",
      dataType: "trigger_payload",
      multiple: true,
      description: "Emits `{ receivedAt, method, path, headers (redacted), query, body }`.",
    },
  ],
  configSchema: webhookTriggerConfigSchema,
  defaultConfig: {
    expectedMethod: "POST",
    authMode: "hmac_sha256",
    signatureHeader: "x-flowforge-signature",
    idempotencyHeader: "idempotency-key",
    dedupWindowSeconds: 86_400,
  },
  defaultTimeoutMs: 5_000,
  maxTimeoutMs: 10_000,
  defaultRetryPolicy: {
    maxAttempts: 1,
    backoffMs: 1_000,
    backoffStrategy: "fixed",
    idempotentByDefault: true,
  },
  sideEffectClass: "none",
  simulationPolicy: "passthrough",
  credentialSlots: [
    {
      slot: "signing_secret",
      label: "Webhook Signing Secret",
      allowedTypes: ["hmac_secret", "api_key"],
      required: false,
    },
  ],
  documentation: {
    summary: "Starts execution when an authenticated external HTTP request arrives.",
    usageNotes:
      "Webhook signing secrets are stored encrypted outside the workflow definition—never place raw secrets inside node config.",
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
