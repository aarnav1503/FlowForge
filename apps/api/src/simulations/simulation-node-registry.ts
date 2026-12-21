import type { NodeManifest, NodeManifestRegistry } from "@flowforge/node-sdk/manifest";
import type {
  SimulationHttpFixtureInput,
  SimulationWarningDto,
} from "@flowforge/shared";

/**
 * Completely isolated simulation node registry.
 * MUST NEVER fall back to production NodeRuntimeRegistry or HTTP adapters.
 */
export interface SimulationNodeContext<TTrigger = unknown> {
  simulationId: string;
  workflowId: string;
  workflowVersionId: string;
  workspaceId: string;
  nodeId: string;
  triggerInput: TTrigger;
  upstreamOutputs: Readonly<Record<string, unknown>>;
  ancestorOutputs: Readonly<Record<string, unknown>>;
  httpFixtureByNodeId: ReadonlyMap<string, SimulationHttpFixtureInput>;
  strictExpressions: boolean;
  simulatedAt: string;
  emitWarning: (warning: SimulationWarningDto) => void;
}

export type SimulationNodeOutcome =
  | {
      status: "COMPLETED";
      output: unknown;
      activeHandles: string[];
      selectedBranch?: string | null;
      simulatedDelayMs?: number | null;
      mocked?: boolean;
      metadata?: Record<string, unknown>;
    }
  | {
      status: "FAILED";
      errorCode: string;
      errorMessage: string;
      metadata?: Record<string, unknown>;
    }
  | {
      status: "UNSUPPORTED";
      errorCode: string;
      errorMessage: string;
      metadata?: Record<string, unknown>;
    };

export interface SimulationNodeHandler<TConfig = unknown> {
  type: string;
  version: number;
  manifest: NodeManifest<TConfig>;
  simulate: (
    config: TConfig,
    ctx: SimulationNodeContext,
  ) => Promise<SimulationNodeOutcome>;
}

export class SimulationNodeRegistry {
  private readonly handlers = new Map<string, SimulationNodeHandler>();

  constructor(private readonly manifestRegistry: NodeManifestRegistry) {}

  register<TConfig>(handler: SimulationNodeHandler<TConfig>): this {
    const key = `${handler.type}@${handler.version}`;
    if (this.handlers.has(key)) {
      throw new Error(`Duplicate simulation handler registration for "${key}".`);
    }
    this.handlers.set(key, handler as SimulationNodeHandler);
    return this;
  }

  get(type: string, version: number): SimulationNodeHandler | undefined {
    return this.handlers.get(`${type}@${version}`);
  }

  getManifestRegistry(): NodeManifestRegistry {
    return this.manifestRegistry;
  }
}
