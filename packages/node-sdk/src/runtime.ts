import type { ValidationIssue } from "@flowforge/workflow-schema";
import type { NodeManifest } from "./manifest.js";

/**
 * Server-only node runtime contract (`@flowforge/node-sdk/runtime`).
 * Concrete node adapters and execution engine are scheduled for Phase 4.
 */
export type NodeExecutionResult<TOutput = unknown> =
  | {
      status: "succeeded";
      output: TOutput;
      activeOutputHandles?: string[];
      metadata?: Record<string, unknown>;
    }
  | {
      status: "waiting";
      resumeAfterMs: number;
      resumeState?: Record<string, unknown>;
      output?: TOutput;
    };

export interface NodeExecutionContext {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  workspaceId: string;
  nodeId: string;
  attempt: number;
  isSimulation: false;
  trigger: unknown;
  upstreamOutputs: Readonly<Record<string, unknown>>;
  signal: AbortSignal;
}

export interface NodeSimulationContext {
  executionId: string;
  workflowId: string;
  workspaceId: string;
  nodeId: string;
  isSimulation: true;
  trigger: unknown;
  upstreamOutputs: Readonly<Record<string, unknown>>;
}

export interface NodeRuntimeDefinition<TConfig = unknown, TOutput = unknown> {
  manifest: NodeManifest<TConfig>;
  validateConfig?: (config: TConfig) => ValidationIssue[];
  execute: (config: TConfig, ctx: NodeExecutionContext) => Promise<NodeExecutionResult<TOutput>>;
  simulate: (config: TConfig, ctx: NodeSimulationContext) => Promise<NodeExecutionResult<TOutput>>;
}

export class NodeExecutionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly options: {
      retryable: boolean;
      category:
        | "config"
        | "network"
        | "timeout"
        | "security"
        | "validation"
        | "cancelled"
        | "internal";
    },
  ) {
    super(message);
    this.name = "NodeExecutionError";
  }
}
