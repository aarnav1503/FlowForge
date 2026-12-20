import { z } from "zod";
import type { NodeManifest } from "../manifest.js";

export const mergeConfigSchema = z
  .object({
    joinPolicy: z.enum(["ANY_ACTIVE", "ALL_ACTIVE"]).default("ANY_ACTIVE"),
    outputMode: z.enum(["keyed", "array", "shallow_merge"]).default("keyed"),
  })
  .strict();

export type MergeConfig = z.infer<typeof mergeConfigSchema>;

export const mergeManifest: NodeManifest<MergeConfig> = {
  type: "merge",
  version: 1,
  displayName: "Merge",
  description: "Combines outputs from multiple upstream branches using a deterministic join policy.",
  category: "flow",
  icon: "git-merge",
  isTrigger: false,
  inputs: [
    {
      id: "input_a",
      label: "Input A",
      dataType: "any",
      required: false,
      multiple: true,
    },
    {
      id: "input_b",
      label: "Input B",
      dataType: "any",
      required: false,
      multiple: true,
    },
  ],
  outputs: [
    {
      id: "output",
      label: "Merged",
      dataType: "object",
      multiple: true,
      description: "Emits merged active branch outputs according to outputMode.",
    },
  ],
  configSchema: mergeConfigSchema,
  defaultConfig: {
    joinPolicy: "ANY_ACTIVE",
    outputMode: "keyed",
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
    summary: "Joins parallel or conditional branches. Defaults to ANY_ACTIVE join policy per architecture baseline.",
  },
  deprecation: { deprecated: false },
  compatibility: { minSchemaVersion: "1.0" },
};
