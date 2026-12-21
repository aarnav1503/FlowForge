import {
  validateWorkflowGraph,
  type WorkflowDefinitionV1,
  type WorkflowEdge,
  type WorkflowNode,
} from "@flowforge/workflow-schema";
import {
  capPersistedOutput,
  SIMULATION_LIMITS,
  type SimulationHttpFixtureInput,
  type SimulationNodeStatus,
  type SimulationOptionsInput,
  type SimulationStatus,
  type SimulationTraceEvent,
  type SimulationTraceEventType,
  type SimulationWarningDto,
} from "@flowforge/shared";
import { createCoreSimulationRegistry } from "./core-node-simulators";
import type { SimulationNodeRegistry } from "./simulation-node-registry";

type EdgeState = "PENDING" | "ACTIVE" | "INACTIVE";

export interface SimulatedNodeRecord {
  nodeId: string;
  nodeType: string;
  nodeVersion: number;
  executionOrder: number;
  status: SimulationNodeStatus;
  inputRefs: Record<string, unknown> | null;
  output: unknown;
  outputTruncated: boolean;
  activeHandles: string[];
  selectedBranch: string | null;
  skipReason: string | null;
  simulatedDelayMs: number | null;
  mocked: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  metadata: Record<string, unknown> | null;
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
}

export interface SimulationRunRequest {
  simulationId: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string;
  graphJson: unknown;
  triggerInput: Record<string, unknown>;
  httpFixtures: SimulationHttpFixtureInput[];
  options: SimulationOptionsInput;
  isCancelled?: () => boolean;
}

export interface SimulationRunOutcome {
  status: Exclude<SimulationStatus, "VALIDATING" | "RUNNING">;
  errorCode: string | null;
  errorMessage: string | null;
  totalNodes: number;
  completedNodes: number;
  failedNodes: number;
  skippedNodes: number;
  unsupportedNodes: number;
  traceEvents: SimulationTraceEvent[];
  warnings: SimulationWarningDto[];
  nodeResults: SimulatedNodeRecord[];
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
}

/**
 * Deterministic, side-effect-free DAG simulation engine.
 * Completely independent from `apps/worker`'s production `DagExecutionEngine`.
 */
export class SimulationEngine {
  private readonly registry: SimulationNodeRegistry;

  constructor(registry?: SimulationNodeRegistry) {
    this.registry = registry ?? createCoreSimulationRegistry();
  }

  async run(request: SimulationRunRequest): Promise<SimulationRunOutcome> {
    const startedAt = new Date();
    const deadlineMs = startedAt.getTime() + SIMULATION_LIMITS.maxRuntimeMs;
    const simulatedAt = startedAt.toISOString();

    const traceEvents: SimulationTraceEvent[] = [];
    const warnings: SimulationWarningDto[] = [];
    const nodeResults: SimulatedNodeRecord[] = [];
    let traceSeq = 0;

    const recordTrace = (
      type: SimulationTraceEventType,
      message: string,
      opts?: { nodeId?: string; nodeType?: string; meta?: Record<string, unknown> },
    ) => {
      if (traceEvents.length >= SIMULATION_LIMITS.maxTraceEvents) return;
      traceSeq += 1;
      traceEvents.push({
        sequence: traceSeq,
        type,
        nodeId: opts?.nodeId ?? null,
        nodeType: opts?.nodeType ?? null,
        timestamp: new Date().toISOString(),
        message,
        ...(opts?.meta ? { meta: opts.meta } : {}),
      });
    };

    const emitWarning = (warning: SimulationWarningDto) => {
      if (warnings.length < 200) warnings.push(warning);
    };

    recordTrace("SIMULATION_REQUESTED", "Simulation requested against pinned workflow version.", {
      meta: { workflowVersionId: request.workflowVersionId },
    });

    const finalize = (
      status: SimulationRunOutcome["status"],
      error?: { code: string; message: string },
    ): SimulationRunOutcome => {
      const finishedAt = new Date();
      const counts = {
        completedNodes: 0,
        failedNodes: 0,
        skippedNodes: 0,
        unsupportedNodes: 0,
      };
      for (const n of nodeResults) {
        if (n.status === "COMPLETED") counts.completedNodes += 1;
        else if (n.status === "FAILED") counts.failedNodes += 1;
        else if (n.status === "SKIPPED") counts.skippedNodes += 1;
        else if (n.status === "UNSUPPORTED") counts.unsupportedNodes += 1;
      }
      return {
        status,
        errorCode: error?.code ?? null,
        errorMessage: error?.message ?? null,
        totalNodes: nodeResults.length,
        ...counts,
        traceEvents,
        warnings,
        nodeResults,
        startedAt,
        finishedAt,
        durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      };
    };

    // Validate graph structure strictly against the shared workflow schema + manifests.
    const validation = validateWorkflowGraph(request.graphJson, {
      mode: "execute",
      knownNodes: this.registry.getManifestRegistry().toKnownNodePortSpecs(),
    });
    if (!validation.valid) {
      const errMsg = validation.errors.map((e) => e.message).join("; ");
      recordTrace("SIMULATION_FAILED", `Workflow validation failed: ${errMsg}`, {
        meta: { errorCode: "WORKFLOW_VALIDATION_FAILED" },
      });
      return finalize("FAILED", {
        code: "WORKFLOW_VALIDATION_FAILED",
        message: errMsg,
      });
    }

    const graph = request.graphJson as WorkflowDefinitionV1;
    if (graph.nodes.length > SIMULATION_LIMITS.maxNodes) {
      const msg = `Workflow exceeds simulation maxNodes limit (${SIMULATION_LIMITS.maxNodes}).`;
      recordTrace("SIMULATION_FAILED", msg, { meta: { errorCode: "SIMULATION_LIMIT_EXCEEDED" } });
      return finalize("FAILED", { code: "SIMULATION_LIMIT_EXCEEDED", message: msg });
    }
    if (graph.edges.length > SIMULATION_LIMITS.maxEdges) {
      const msg = `Workflow exceeds simulation maxEdges limit (${SIMULATION_LIMITS.maxEdges}).`;
      recordTrace("SIMULATION_FAILED", msg, { meta: { errorCode: "SIMULATION_LIMIT_EXCEEDED" } });
      return finalize("FAILED", { code: "SIMULATION_LIMIT_EXCEEDED", message: msg });
    }

    recordTrace("SIMULATION_VALIDATED", "Workflow graph passed validation.", {
      meta: { nodeCount: graph.nodes.length, edgeCount: graph.edges.length },
    });
    recordTrace("SIMULATION_STARTED", "Deterministic DAG simulation started.");

    const nodeMap = new Map<string, WorkflowNode>(graph.nodes.map((n) => [n.id, n]));
    const incomingEdges = new Map<string, WorkflowEdge[]>();
    const outgoingEdges = new Map<string, WorkflowEdge[]>();
    const edgeStates = new Map<string, EdgeState>();
    const nodeState = new Map<string, { status: SimulationNodeStatus; output: unknown }>();
    const httpFixtureByNodeId = new Map<string, SimulationHttpFixtureInput>(
      request.httpFixtures.map((f) => [f.nodeId, f]),
    );

    for (const node of graph.nodes) {
      incomingEdges.set(node.id, []);
      outgoingEdges.set(node.id, []);
    }
    for (const edge of graph.edges) {
      incomingEdges.get(edge.target)?.push(edge);
      outgoingEdges.get(edge.source)?.push(edge);
      edgeStates.set(edge.id, "PENDING");
    }

    const markOutgoingEdges = (nodeId: string, activeHandles: string[] | null) => {
      const activeSet = activeHandles ? new Set(activeHandles) : null;
      for (const edge of outgoingEdges.get(nodeId) ?? []) {
        const handle = edge.sourceHandle ?? "output";
        edgeStates.set(edge.id, activeSet && activeSet.has(handle) ? "ACTIVE" : "INACTIVE");
      }
    };

    const collectAncestorOutputs = (nodeId: string): Record<string, unknown> => {
      const visited = new Set<string>();
      const queue = (incomingEdges.get(nodeId) ?? [])
        .filter((e) => edgeStates.get(e.id) === "ACTIVE")
        .map((e) => e.source);
      const outputs: Record<string, unknown> = {};
      while (queue.length > 0) {
        const curr = queue.shift()!;
        if (visited.has(curr)) continue;
        visited.add(curr);
        const state = nodeState.get(curr);
        if (state && state.status === "COMPLETED") {
          outputs[curr] = state.output;
        }
        for (const edge of incomingEdges.get(curr) ?? []) {
          if (edgeStates.get(edge.id) === "ACTIVE" && !visited.has(edge.source)) {
            queue.push(edge.source);
          }
        }
      }
      return outputs;
    };

    const sortedNodeIds = [...nodeMap.keys()].sort();
    let steps = 0;
    let executionOrder = 0;
    let fatalError: { code: string; message: string } | undefined;

    while (steps < SIMULATION_LIMITS.maxSteps) {
      if (request.isCancelled?.()) {
        recordTrace("SIMULATION_CANCELLED", "Simulation cancelled.");
        return finalize("CANCELLED", { code: "SIMULATION_CANCELLED", message: "Simulation cancelled." });
      }
      if (Date.now() > deadlineMs) {
        const err = {
          code: "SIMULATION_TIMEOUT",
          message: `Simulation exceeded max runtime limit of ${SIMULATION_LIMITS.maxRuntimeMs}ms.`,
        };
        recordTrace("SIMULATION_FAILED", err.message, { meta: { errorCode: err.code } });
        return finalize("FAILED", err);
      }

      const toSkip: Array<{ node: WorkflowNode; reason: string }> = [];
      const ready: WorkflowNode[] = [];

      for (const nodeId of sortedNodeIds) {
        if (nodeState.has(nodeId)) continue;
        const node = nodeMap.get(nodeId)!;
        const incoming = incomingEdges.get(nodeId) ?? [];

        if (incoming.length === 0) {
          ready.push(node);
          continue;
        }

        const states = incoming.map((e) => edgeStates.get(e.id) ?? "PENDING");
        const hasPending = states.includes("PENDING");
        const hasActive = states.includes("ACTIVE");
        const allInactive = states.every((s) => s === "INACTIVE");

        if (node.type === "merge") {
          const cfg = (node.config ?? {}) as { joinPolicy?: "ANY_ACTIVE" | "ALL_ACTIVE" };
          const joinPolicy = cfg.joinPolicy ?? "ANY_ACTIVE";
          if (joinPolicy === "ALL_ACTIVE") {
            if (states.includes("INACTIVE")) {
              toSkip.push({ node, reason: "UPSTREAM_BRANCH_INACTIVE" });
            } else if (!hasPending && states.every((s) => s === "ACTIVE")) {
              ready.push(node);
            }
          } else {
            // ANY_ACTIVE: wait until no incoming edge is pending so all active branches are deterministic.
            if (!hasPending) {
              if (hasActive) ready.push(node);
              else toSkip.push({ node, reason: "NO_ACTIVE_UPSTREAM" });
            }
          }
          continue;
        }

        if (allInactive) {
          toSkip.push({ node, reason: "BRANCH_NOT_TAKEN" });
        } else if (!hasPending && hasActive) {
          ready.push(node);
        }
      }

      if (toSkip.length === 0 && ready.length === 0) {
        break;
      }

      for (const { node, reason } of toSkip) {
        executionOrder += 1;
        const now = new Date();
        nodeState.set(node.id, { status: "SKIPPED", output: null });
        markOutgoingEdges(node.id, null);
        nodeResults.push({
          nodeId: node.id,
          nodeType: node.type,
          nodeVersion: node.version,
          executionOrder,
          status: "SKIPPED",
          inputRefs: {
            upstreamNodeIds: (incomingEdges.get(node.id) ?? []).map((e) => e.source),
          },
          output: null,
          outputTruncated: false,
          activeHandles: [],
          selectedBranch: null,
          skipReason: reason,
          simulatedDelayMs: null,
          mocked: false,
          errorCode: null,
          errorMessage: null,
          metadata: null,
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
        });
        recordTrace("NODE_SIMULATION_SKIPPED", `Node "${node.id}" skipped (${reason}).`, {
          nodeId: node.id,
          nodeType: node.type,
          meta: { skipReason: reason },
        });
      }

      for (const node of ready) {
        if (request.isCancelled?.()) {
          recordTrace("SIMULATION_CANCELLED", "Simulation cancelled.");
          return finalize("CANCELLED", {
            code: "SIMULATION_CANCELLED",
            message: "Simulation cancelled.",
          });
        }
        steps += 1;
        executionOrder += 1;
        const nodeStart = new Date();
        const activeIncoming = (incomingEdges.get(node.id) ?? []).filter(
          (e) => edgeStates.get(e.id) === "ACTIVE",
        );
        const upstreamOutputs: Record<string, unknown> = {};
        for (const edge of activeIncoming) {
          const st = nodeState.get(edge.source);
          if (st && st.status === "COMPLETED") {
            upstreamOutputs[edge.source] = st.output;
          }
        }
        const ancestorOutputs = collectAncestorOutputs(node.id);
        const inputRefs = {
          upstreamNodeIds: activeIncoming.map((e) => e.source),
          usesTriggerInput: activeIncoming.length === 0,
        };

        recordTrace("NODE_SIMULATION_STARTED", `Simulating node "${node.id}" (${node.type}@${node.version}).`, {
          nodeId: node.id,
          nodeType: node.type,
        });

        const handler = this.registry.get(node.type, node.version);
        if (!handler) {
          const nodeEnd = new Date();
          const msg = `No simulation handler registered for "${node.type}@${node.version}". Production runtime fallback is forbidden.`;
          nodeState.set(node.id, { status: "UNSUPPORTED", output: null });
          markOutgoingEdges(node.id, null);
          nodeResults.push({
            nodeId: node.id,
            nodeType: node.type,
            nodeVersion: node.version,
            executionOrder,
            status: "UNSUPPORTED",
            inputRefs,
            output: null,
            outputTruncated: false,
            activeHandles: [],
            selectedBranch: null,
            skipReason: null,
            simulatedDelayMs: null,
            mocked: false,
            errorCode: "SIMULATION_NODE_UNSUPPORTED",
            errorMessage: msg,
            metadata: null,
            startedAt: nodeStart,
            finishedAt: nodeEnd,
            durationMs: Math.max(0, nodeEnd.getTime() - nodeStart.getTime()),
          });
          fatalError ??= { code: "SIMULATION_NODE_UNSUPPORTED", message: msg };
          recordTrace("NODE_SIMULATION_FAILED", msg, {
            nodeId: node.id,
            nodeType: node.type,
            meta: { errorCode: "SIMULATION_NODE_UNSUPPORTED" },
          });
          if (request.options.failFast) break;
          continue;
        }

        const configCheck = this.registry
          .getManifestRegistry()
          .validateNodeConfig(node.type, node.version, node.config ?? {});
        if (!configCheck.valid) {
          const nodeEnd = new Date();
          const msg = configCheck.errors.map((i) => i.message).join("; ");
          nodeState.set(node.id, { status: "FAILED", output: null });
          markOutgoingEdges(node.id, null);
          nodeResults.push({
            nodeId: node.id,
            nodeType: node.type,
            nodeVersion: node.version,
            executionOrder,
            status: "FAILED",
            inputRefs,
            output: null,
            outputTruncated: false,
            activeHandles: [],
            selectedBranch: null,
            skipReason: null,
            simulatedDelayMs: null,
            mocked: false,
            errorCode: "NODE_CONFIG_INVALID",
            errorMessage: msg,
            metadata: null,
            startedAt: nodeStart,
            finishedAt: nodeEnd,
            durationMs: Math.max(0, nodeEnd.getTime() - nodeStart.getTime()),
          });
          fatalError ??= { code: "NODE_CONFIG_INVALID", message: msg };
          recordTrace("NODE_SIMULATION_FAILED", msg, {
            nodeId: node.id,
            nodeType: node.type,
            meta: { errorCode: "NODE_CONFIG_INVALID" },
          });
          if (request.options.failFast) break;
          continue;
        }

        const outcome = await handler.simulate(configCheck.normalizedConfig ?? {}, {
          simulationId: request.simulationId,
          workflowId: request.workflowId,
          workflowVersionId: request.workflowVersionId,
          workspaceId: request.workspaceId,
          nodeId: node.id,
          triggerInput: request.triggerInput,
          upstreamOutputs,
          ancestorOutputs,
          httpFixtureByNodeId,
          strictExpressions: request.options.strictExpressions,
          simulatedAt,
          emitWarning,
        });

        const nodeEnd = new Date();
        const durationMs = Math.max(0, nodeEnd.getTime() - nodeStart.getTime());

        if (outcome.status === "COMPLETED") {
          const capped = capPersistedOutput(outcome.output, SIMULATION_LIMITS.maxNodeOutputBytes);
          nodeState.set(node.id, { status: "COMPLETED", output: capped.value });
          markOutgoingEdges(node.id, outcome.activeHandles);
          nodeResults.push({
            nodeId: node.id,
            nodeType: node.type,
            nodeVersion: node.version,
            executionOrder,
            status: "COMPLETED",
            inputRefs,
            output: capped.value,
            outputTruncated: capped.truncated,
            activeHandles: outcome.activeHandles,
            selectedBranch: outcome.selectedBranch ?? null,
            skipReason: null,
            simulatedDelayMs: outcome.simulatedDelayMs ?? null,
            mocked: outcome.mocked ?? false,
            errorCode: null,
            errorMessage: null,
            metadata: outcome.metadata ?? null,
            startedAt: nodeStart,
            finishedAt: nodeEnd,
            durationMs,
          });
          recordTrace("NODE_SIMULATION_COMPLETED", `Node "${node.id}" simulated successfully.`, {
            nodeId: node.id,
            nodeType: node.type,
            meta: {
              ...(outcome.selectedBranch ? { selectedBranch: outcome.selectedBranch } : {}),
              ...(outcome.simulatedDelayMs ? { simulatedDelayMs: outcome.simulatedDelayMs } : {}),
              ...(outcome.mocked ? { mocked: true } : {}),
            },
          });
        } else {
          nodeState.set(node.id, { status: outcome.status, output: null });
          markOutgoingEdges(node.id, null);
          nodeResults.push({
            nodeId: node.id,
            nodeType: node.type,
            nodeVersion: node.version,
            executionOrder,
            status: outcome.status,
            inputRefs,
            output: null,
            outputTruncated: false,
            activeHandles: [],
            selectedBranch: null,
            skipReason: null,
            simulatedDelayMs: null,
            mocked: false,
            errorCode: outcome.errorCode,
            errorMessage: outcome.errorMessage,
            metadata: outcome.metadata ?? null,
            startedAt: nodeStart,
            finishedAt: nodeEnd,
            durationMs,
          });
          fatalError ??= { code: outcome.errorCode, message: outcome.errorMessage };
          recordTrace(
            "NODE_SIMULATION_FAILED",
            `Node "${node.id}" simulation failed (${outcome.errorCode}): ${outcome.errorMessage}`,
            {
              nodeId: node.id,
              nodeType: node.type,
              meta: { errorCode: outcome.errorCode },
            },
          );
          if (request.options.failFast) break;
        }
      }

      if (fatalError && request.options.failFast) {
        break;
      }
    }

    if (steps >= SIMULATION_LIMITS.maxSteps) {
      const err = {
        code: "SIMULATION_STEP_LIMIT_EXCEEDED",
        message: `Simulation exceeded max step limit of ${SIMULATION_LIMITS.maxSteps}.`,
      };
      recordTrace("SIMULATION_FAILED", err.message, { meta: { errorCode: err.code } });
      return finalize("FAILED", err);
    }

    if (fatalError) {
      recordTrace("SIMULATION_FAILED", `Simulation failed: ${fatalError.message}`, {
        meta: { errorCode: fatalError.code },
      });
      return finalize("FAILED", fatalError);
    }

    recordTrace("SIMULATION_COMPLETED", "Simulation completed successfully.");
    return finalize("COMPLETED");
  }
}
