import { z } from "zod";
import type { NodeManifest } from "../manifest.js";

export const manualTriggerConfigSchema = z
  .object({
    samplePayload: z.record(z.unknown()).default({}),
  })
  .strict();

export type ManualTriggerConfig = z.infer<typeof manualTriggerConfigSchema>;

export const manualTriggerOutputSchema = z.object({
  triggeredAt: z.string(),
  source: z.literal("manual"),
  body: z.record(z.unknown()),
});

export const manualTriggerManifest: NodeManifest<ManualTriggerConfig> = {
  type: "manual_trigger",
  version: 1,
  displayName: "Manual Trigger",
  description: "Starts a workflow run manually with optional sample trigger input.",
  category: "trigger",
  icon: "play",
  isTrigger: true,
  inputs: [],
  outputs: [
    {
      id: "output",
      label: "Output",
      dataType: "trigger_payload",
      multiple: true,
      description: "Emits `{ triggeredAt, source: 'manual', body }`.",
    },
  ],
  configSchema: manualTriggerConfigSchema,
  defaultConfig: {
    samplePayload: {},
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
  documentation: {
    summary: "Entry point for interactively running a workflow from the UI or API.",
    usageNotes: "Provide samplePayload as a JSON object for convenient testing and simulation.",
    examples: [
      {
        title: "Sample order payload",
        config: { samplePayload: { orderId: "ORD-1001", total: 6200 } },
      },
    ],
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
