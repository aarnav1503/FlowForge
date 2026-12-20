import { z } from "zod";
import { WORKFLOW_LIMITS } from "@flowforge/shared";
import type { NodeManifest } from "../manifest.js";

const UNIT_MS: Record<"ms" | "seconds" | "minutes" | "hours", number> = {
  ms: 1,
  seconds: 1_000,
  minutes: 60_000,
  hours: 3_600_000,
};

export const delayConfigSchema = z
  .object({
    duration: z.number().finite().positive("Delay duration must be greater than zero.").default(5),
    unit: z.enum(["ms", "seconds", "minutes", "hours"]).default("seconds"),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const totalMs = cfg.duration * UNIT_MS[cfg.unit];
    if (totalMs < WORKFLOW_LIMITS.minDelayMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["duration"],
        message: `Delay must be at least ${WORKFLOW_LIMITS.minDelayMs} ms.`,
      });
    }
    if (totalMs > WORKFLOW_LIMITS.maxDelayMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["duration"],
        message: `Delay must not exceed ${WORKFLOW_LIMITS.maxDelayMs} ms (24 hours).`,
      });
    }
  });

export type DelayConfig = z.infer<typeof delayConfigSchema>;

export const delayManifest: NodeManifest<DelayConfig> = {
  type: "delay",
  version: 1,
  displayName: "Delay",
  description: "Suspends workflow continuation for a configured bounded duration.",
  category: "flow",
  icon: "clock",
  isTrigger: false,
  inputs: [
    {
      id: "input",
      label: "Input",
      dataType: "any",
      required: false,
      multiple: true,
    },
  ],
  outputs: [
    {
      id: "output",
      label: "Continue",
      dataType: "any",
      multiple: true,
      description: "Continuation port resumed after the configured duration elapses.",
    },
  ],
  configSchema: delayConfigSchema,
  defaultConfig: {
    duration: 5,
    unit: "seconds",
  },
  defaultTimeoutMs: 5_000,
  maxTimeoutMs: 10_000,
  defaultRetryPolicy: {
    maxAttempts: 1,
    backoffMs: 1_000,
    backoffStrategy: "fixed",
    idempotentByDefault: true,
  },
  sideEffectClass: "wait",
  simulationPolicy: "fast_forward",
  documentation: {
    summary: "Non-blocking wait step (runtime scheduling via BullMQ delayed jobs arrives in Phase 4).",
    usageNotes: `Supported range: ${WORKFLOW_LIMITS.minDelayMs}ms to 24 hours.`,
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
