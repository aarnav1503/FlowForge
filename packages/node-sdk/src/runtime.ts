import type { ValidationIssue } from "@flowforge/workflow-schema";
import type {
  NodeCredentialType,
  NodeManifest,
} from "./manifest.js";
import { NodeManifestRegistry, NodeRegistryError } from "./registry.js";

/**
 * Server-only node runtime contract (`@flowforge/node-sdk/runtime`).
 * MUST NEVER be imported by browser bundles (`apps/web`).
 * Concrete execution handlers, BullMQ processing, and HTTP adapters are Phase 4+.
 */
export type DecryptedCredential =
  | { type: "bearer_token"; token: string }
  | { type: "api_key"; key: string; headerName?: string }
  | { type: "basic_auth"; username: string; password: string }
  | { type: "hmac_secret"; secret: string };

export interface CredentialResolver {
  get: (slot: string) => Promise<DecryptedCredential | null>;
  allowedTypes?: readonly NodeCredentialType[];
}

export interface NodeLogger {
  debug: (message: string, meta?: Record<string, unknown>) => void;
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

export interface NodeExecutionLimits {
  maxResponseBytes: number;
  maxOutputBytes: number;
  maxRedirects: number;
  maxDelayMs: number;
  allowPrivateNetwork: boolean;
}

export interface NodeRetryMetadata {
  attempt: number;
  maxAttempts: number;
  backoffMs: number;
  backoffStrategy: "fixed" | "exponential";
  isRetryable: boolean;
}

export interface NodeTimeoutMetadata {
  timeoutMs: number;
  startedAt: string;
  deadlineAt: string;
}

export interface NodeExecutionMetadata {
  correlationId: string;
  triggerType: "MANUAL" | "WEBHOOK" | "RETRY" | "SCHEDULE";
  triggeredAt: string;
  retry: NodeRetryMetadata;
  timeout: NodeTimeoutMetadata;
}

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

export interface NodeExecutionContext<
  TTrigger = unknown,
  TInput = Readonly<Record<string, unknown>>,
> {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  workspaceId: string;
  nodeId: string;
  attempt: number;
  isSimulation: false;
  trigger: TTrigger;
  upstreamOutputs: TInput;
  /** All completed ancestor node outputs on active paths (used for multi-hop template refs). */
  ancestorOutputs?: Readonly<Record<string, unknown>>;
  credentials: CredentialResolver;
  logger: NodeLogger;
  limits: NodeExecutionLimits;
  metadata: NodeExecutionMetadata;
  signal: AbortSignal;
}

export interface SimulationHttpFixture {
  nodeId?: string;
  method?: string;
  urlPattern?: string;
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export interface SimulationWarning {
  code: string;
  severity: "info" | "warning";
  nodeId: string;
  message: string;
}

export interface NodeSimulationContext<
  TTrigger = unknown,
  TInput = Readonly<Record<string, unknown>>,
> {
  executionId: string;
  workflowId: string;
  workspaceId: string;
  nodeId: string;
  isSimulation: true;
  trigger: TTrigger;
  upstreamOutputs: TInput;
  httpFixtures: readonly SimulationHttpFixture[];
  logger: NodeLogger;
  emitWarning: (warning: SimulationWarning) => void;
}

export interface NodeRuntimeDefinition<
  TConfig = unknown,
  TOutput = unknown,
  TInput = Readonly<Record<string, unknown>>,
  TTrigger = unknown,
> {
  manifest: NodeManifest<TConfig>;
  validateConfig?: (config: TConfig) => ValidationIssue[];
  isIdempotent?: (config: TConfig) => boolean;
  execute: (
    config: TConfig,
    ctx: NodeExecutionContext<TTrigger, TInput>,
  ) => Promise<NodeExecutionResult<TOutput>>;
  simulate: (
    config: TConfig,
    ctx: NodeSimulationContext<TTrigger, TInput>,
  ) => Promise<NodeExecutionResult<TOutput>>;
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
      details?: Record<string, unknown>;
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = "NodeExecutionError";
  }
}

/**
 * Server-side registry that keeps runtime implementations strictly isolated
 * from browser-safe manifests. Phase 4's worker will populate this registry.
 */
export class NodeRuntimeRegistry {
  private readonly handlers = new Map<string, NodeRuntimeDefinition>();

  constructor(private readonly manifestRegistry = new NodeManifestRegistry()) {}

  register<TConfig, TOutput, TInput, TTrigger>(
    definition: NodeRuntimeDefinition<TConfig, TOutput, TInput, TTrigger>,
  ): this {
    this.manifestRegistry.register(definition.manifest);
    const key = `${definition.manifest.type}@${definition.manifest.version}`;
    this.handlers.set(key, definition as NodeRuntimeDefinition);
    return this;
  }

  getRuntime(type: string, version: number): NodeRuntimeDefinition {
    this.manifestRegistry.getOrThrow(type, version);
    const handler = this.handlers.get(`${type}@${version}`);
    if (!handler) {
      throw new NodeRegistryError(
        "NODE_RUNTIME_NOT_REGISTERED",
        `Runtime handler for node "${type}" version ${version} is not registered.`,
      );
    }
    return handler;
  }

  /** Exposes only the browser-safe manifest registry (never handlers). */
  getManifestRegistry(): NodeManifestRegistry {
    return this.manifestRegistry;
  }
}

export * from "./integrations.js";
export * from "./runtime-impl/ssrf-guard.js";
export * from "./runtime-impl/condition-evaluator.js";
export * from "./runtime-impl/core-runtime.js";
