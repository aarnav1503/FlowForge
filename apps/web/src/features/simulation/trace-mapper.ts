import type { WorkflowEdge } from "@flowforge/workflow-schema";
import type { SimulationNodeResultDto, SimulationRunDetailDto } from "./types";

export interface SimulationTraceOverlay {
  nodeResultsById: Map<string, SimulationNodeResultDto>;
  traversedEdgeIds: Set<string>;
  untakenEdgeIds: Set<string>;
  activeNodeId: string | null;
}

/**
 * Deterministically maps a SimulationRunDetailDto onto graph nodes and edges.
 *
 * CRITICAL: Edge traversal is ONLY marked when the source node explicitly emitted
 * the edge's `sourceHandle` inside `activeHandles` (never inferred merely because
 * both endpoints executed).
 */
export function buildSimulationTraceOverlay(
  run: SimulationRunDetailDto | null,
  edges: WorkflowEdge[],
): SimulationTraceOverlay {
  const nodeResultsById = new Map<string, SimulationNodeResultDto>();
  const traversedEdgeIds = new Set<string>();
  const untakenEdgeIds = new Set<string>();

  if (!run) {
    return {
      nodeResultsById,
      traversedEdgeIds,
      untakenEdgeIds,
      activeNodeId: null,
    };
  }

  let activeNodeId: string | null = null;
  for (const result of run.nodeResults) {
    nodeResultsById.set(result.nodeId, result);
    if (result.status === "RUNNING") {
      activeNodeId = result.nodeId;
    }
  }

  for (const edge of edges) {
    const sourceResult = nodeResultsById.get(edge.source);
    const targetResult = nodeResultsById.get(edge.target);

    if (!sourceResult) {
      untakenEdgeIds.add(edge.id);
      continue;
    }

    const handleActivated =
      sourceResult.status === "COMPLETED" &&
      sourceResult.activeHandles.includes(edge.sourceHandle);

    if (handleActivated && targetResult && targetResult.status !== "SKIPPED") {
      traversedEdgeIds.add(edge.id);
    } else if (
      sourceResult.status === "SKIPPED" ||
      sourceResult.status === "FAILED" ||
      sourceResult.status === "UNSUPPORTED" ||
      (sourceResult.status === "COMPLETED" && !sourceResult.activeHandles.includes(edge.sourceHandle))
    ) {
      untakenEdgeIds.add(edge.id);
    }
  }

  return {
    nodeResultsById,
    traversedEdgeIds,
    untakenEdgeIds,
    activeNodeId,
  };
}
