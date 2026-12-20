import type { ZodType } from "zod";

/**
 * Browser-safe node contract entry point (`@flowforge/node-sdk/manifest`).
 * Must never import Node.js built-ins, crypto, or execution handlers.
 */
export type NodeCategory = "trigger" | "data" | "logic" | "network" | "flow" | "utility";

export type SideEffectClass =
  | "none"
  | "internal_log"
  | "wait"
  | "external_read"
  | "external_write";

export type SimulationPolicy = "passthrough" | "execute_pure" | "mock_required" | "fast_forward";

export interface NodePortDefinition {
  id: string;
  label: string;
  multiple?: boolean;
  required?: boolean;
}

export interface NodeManifest<TConfig = unknown> {
  type: string;
  version: number;
  displayName: string;
  description: string;
  category: NodeCategory;
  icon: string;
  isTrigger: boolean;
  inputs: NodePortDefinition[];
  outputs: NodePortDefinition[];
  configSchema: ZodType<TConfig>;
  defaultConfig: TConfig;
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  defaultRetryPolicy: {
    maxAttempts: number;
    backoffMs: number;
    backoffStrategy: "fixed" | "exponential";
  };
  sideEffectClass: SideEffectClass | ((config: TConfig) => SideEffectClass);
  simulationPolicy: SimulationPolicy;
}
