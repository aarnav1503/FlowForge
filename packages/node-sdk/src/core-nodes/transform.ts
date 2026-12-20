import { z } from "zod";
import type { NodeManifest } from "../manifest.js";
import { hasForbiddenPathSegment } from "../security.js";

export const transformMappingSchema = z
  .object({
    targetKey: z
      .string()
      .trim()
      .min(1, "targetKey is required.")
      .max(128)
      .refine(
        (key) => !hasForbiddenPathSegment(key),
        "targetKey must not contain forbidden prototype keys.",
      ),
    valueType: z.enum(["literal", "template"]).default("template"),
    value: z.unknown(),
  })
  .strict();

export const transformConfigSchema = z
  .object({
    mode: z.enum(["replace", "merge"]).default("replace"),
    mappings: z.array(transformMappingSchema).max(100).default([]),
  })
  .strict();

export type TransformConfig = z.infer<typeof transformConfigSchema>;

export const transformManifest: NodeManifest<TransformConfig> = {
  type: "transform",
  version: 1,
  displayName: "Transform",
  description: "Maps and reshapes structured JSON data using safe deterministic mappings.",
  category: "data",
  icon: "wand-sparkles",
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
      label: "Output",
      dataType: "object",
      multiple: true,
      description: "Emits the transformed JSON object.",
    },
  ],
  configSchema: transformConfigSchema,
  defaultConfig: {
    mode: "replace",
    mappings: [],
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
  simulationPolicy: "execute_pure",
  documentation: {
    summary: "Declarative field mapping (no arbitrary JavaScript or eval execution).",
    examples: [
      {
        title: "Normalize order summary",
        config: {
          mode: "replace",
          mappings: [
            { targetKey: "orderId", valueType: "template", value: "{{trigger.body.id}}" },
            { targetKey: "currency", valueType: "literal", value: "USD" },
          ],
        },
      },
    ],
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
