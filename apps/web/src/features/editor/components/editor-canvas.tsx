import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type NodeTypes,
  type OnNodeDrag,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { AlertCircle, Plus, Workflow, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { WorkflowDefinitionV1 } from "@flowforge/workflow-schema";
import { EmptyState } from "@/components/feedback";
import { Button, IconButton } from "@/components/ui";
import type { ExecutionTraceOverlay } from "@/features/executions";
import type { EditorMode, SimulationTraceOverlay } from "@/features/simulation";
import type { EditorValidationSummary } from "../graph-utils";
import { VISUAL_CATEGORY_STYLES, getVisualCategory } from "../node-catalog";
import {
  WorkflowCanvasNode,
  type EditorFlowNode,
  type EditorFlowNodeData,
} from "./workflow-node";

const nodeTypes: NodeTypes = {
  workflowNode: WorkflowCanvasNode,
};

const FIT_VIEW_OPTIONS = { padding: 0.25, maxZoom: 1 } as const;

export interface EditorCanvasProps {
  graph: WorkflowDefinitionV1;
  mode: EditorMode;
  simulationTrace: SimulationTraceOverlay | null;
  executionTrace: ExecutionTraceOverlay | null;
  validation: EditorValidationSummary;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  connectionError: string | null;
  onClearConnectionError: () => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onClearSelection: () => void;
  onMoveNodes: (updates: Array<{ id: string; position: { x: number; y: number } }>, recordHistory: boolean) => void;
  onConnect: (params: Connection) => boolean;
  onOpenNodePicker: () => void;
  hideMiniMap?: boolean;
}

export function EditorCanvas({
  graph,
  mode,
  simulationTrace,
  executionTrace,
  validation,
  selectedNodeId,
  selectedEdgeId,
  connectionError,
  onClearConnectionError,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onMoveNodes,
  onConnect,
  onOpenNodePicker,
  hideMiniMap = false,
}: EditorCanvasProps) {
  const isEditable = mode === "design";
  const isSimulateMode = mode === "simulate";
  const isRunsMode = mode === "runs";

  const [dragPositions, setDragPositions] = useState<Map<string, { x: number; y: number }>>(
    () => new Map(),
  );
  // Preserve referential identity of per-node `data` objects so React.memo on
  // WorkflowCanvasNode skips re-rendering unaffected nodes on 25/50/100+ node graphs.
  const nodeDataCacheRef = useRef<Map<string, EditorFlowNodeData>>(new Map());

  const flowNodes: EditorFlowNode[] = useMemo(() => {
    const cache = nodeDataCacheRef.current;
    const seenIds = new Set<string>();

    const nodes = graph.nodes.map((node) => {
      seenIds.add(node.id);
      const nodeIssues = validation.issuesByNodeId.get(node.id) ?? [];
      const isUnknown = validation.unknownNodeIds.has(node.id);
      const simulationResult = isSimulateMode
        ? simulationTrace?.nodeResultsById.get(node.id)
        : undefined;
      const nodeExecution = isRunsMode
        ? executionTrace?.latestByNodeId.get(node.id)
        : undefined;
      const draggingPos = dragPositions.get(node.id);

      const prevData = cache.get(node.id);
      let data: EditorFlowNodeData;
      if (
        prevData &&
        prevData.workflowNode === node &&
        prevData.isUnknown === isUnknown &&
        prevData.isSimulateMode === isSimulateMode &&
        prevData.isRunsMode === isRunsMode &&
        prevData.simulationResult === simulationResult &&
        prevData.nodeExecution === nodeExecution &&
        prevData.issues.length === nodeIssues.length &&
        prevData.issues.every((item, idx) => item === nodeIssues[idx])
      ) {
        data = prevData;
      } else {
        data = {
          workflowNode: node,
          issues: nodeIssues,
          isUnknown,
          isSimulateMode,
          isRunsMode,
          simulationResult,
          nodeExecution,
        };
        cache.set(node.id, data);
      }

      return {
        id: node.id,
        type: "workflowNode" as const,
        position: draggingPos ?? node.position,
        selected: node.id === selectedNodeId,
        draggable: isEditable,
        data,
      };
    });

    for (const cachedId of cache.keys()) {
      if (!seenIds.has(cachedId)) {
        cache.delete(cachedId);
      }
    }

    return nodes;
  }, [
    dragPositions,
    executionTrace,
    graph.nodes,
    isEditable,
    isRunsMode,
    isSimulateMode,
    selectedNodeId,
    simulationTrace,
    validation.issuesByNodeId,
    validation.unknownNodeIds,
  ]);

  const flowEdges: Edge[] = useMemo(() => {
    return graph.edges.map((edge) => {
      const isSimTraversed = isSimulateMode && simulationTrace?.traversedEdgeIds.has(edge.id);
      const isSimUntaken = isSimulateMode && simulationTrace?.untakenEdgeIds.has(edge.id);
      const isExecTraversed = isRunsMode && executionTrace?.traversedEdgeIds.has(edge.id);
      const isExecUntaken = isRunsMode && executionTrace?.untakenEdgeIds.has(edge.id);

      return {
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
        label: edge.label,
        selected: edge.id === selectedEdgeId,
        style: isExecTraversed
          ? {
              // Real execution path: SOLID accent path (distinct from dashed blue simulations).
              stroke: "#625BF6",
              strokeWidth: 2.5,
            }
          : isSimTraversed
            ? {
                // Simulation path: blue dashed (never confused with live executions).
                stroke: "#1D66B0",
                strokeWidth: 2.5,
                strokeDasharray: "8 6",
              }
            : isExecUntaken || isSimUntaken
              ? {
                  stroke: "#A9AFBF",
                  strokeWidth: 1.5,
                  opacity: 0.3,
                }
              : {
                  stroke: edge.id === selectedEdgeId ? "#625BF6" : "#8A91A3",
                  strokeWidth: edge.id === selectedEdgeId ? 2.5 : 1.75,
                },
      };
    });
  }, [executionTrace, graph.edges, isRunsMode, isSimulateMode, selectedEdgeId, simulationTrace]);

  const handleNodeDrag: OnNodeDrag<EditorFlowNode> = useCallback(
    (_, node, nodes) => {
      if (!isEditable) return;
      const dragged = nodes.length > 0 ? nodes : [node];
      setDragPositions((prev) => {
        const next = new Map(prev);
        for (const n of dragged) {
          next.set(n.id, n.position);
        }
        return next;
      });
    },
    [isEditable],
  );

  const handleNodeDragStop: OnNodeDrag<EditorFlowNode> = useCallback(
    (_, node, nodes) => {
      if (!isEditable) return;
      const dragged = nodes.length > 0 ? nodes : [node];
      setDragPositions((prev) => {
        const next = new Map(prev);
        for (const n of dragged) {
          next.delete(n.id);
        }
        return next;
      });
      onMoveNodes(
        dragged.map((n) => ({ id: n.id, position: n.position })),
        true,
      );
    },
    [isEditable, onMoveNodes],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!isEditable) return;
      onConnect(connection);
    },
    [isEditable, onConnect],
  );

  const handleNodeClick = useCallback(
    (_: unknown, node: EditorFlowNode) => {
      onSelectNode(node.id);
    },
    [onSelectNode],
  );

  const handleEdgeClick = useCallback(
    (_: unknown, edge: Edge) => {
      onSelectEdge(edge.id);
    },
    [onSelectEdge],
  );

  const resolveMiniMapNodeColor = useCallback(
    (n: { data?: unknown; selected?: boolean }) => {
      const nodeData = n.data as EditorFlowNodeData | undefined;
      const wfNode = nodeData?.workflowNode;
      if (!wfNode) return "#C3C8D6";
      if (isRunsMode && nodeData.nodeExecution) {
        if (nodeData.nodeExecution.status === "FAILED") return "#BC2F3B";
        if (nodeData.nodeExecution.status === "COMPLETED") return "#147A4D";
        if (nodeData.nodeExecution.status === "RUNNING") return "#625BF6";
        if (nodeData.nodeExecution.status === "WAITING") return "#8F5A00";
        if (nodeData.nodeExecution.status === "SKIPPED" || nodeData.nodeExecution.status === "CANCELLED") {
          return "#C3C8D6";
        }
      }
      if (isSimulateMode && nodeData.simulationResult) {
        if (nodeData.simulationResult.status === "FAILED") return "#BC2F3B";
        if (nodeData.simulationResult.status === "COMPLETED") return "#1D66B0";
        if (nodeData.simulationResult.status === "SKIPPED") return "#C3C8D6";
      }
      return n.selected
        ? "#625BF6"
        : VISUAL_CATEGORY_STYLES[getVisualCategory(wfNode.type)].color;
    },
    [isRunsMode, isSimulateMode],
  );

  return (
    <div className="relative h-full min-h-[360px] w-full flex-1 bg-[var(--bg)]">
      {connectionError && isEditable ? (
        <div
          role="alert"
          className="absolute top-3 left-1/2 z-20 flex w-[min(460px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--surface)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)] shadow-[var(--shadow-dialog)]"
        >
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{connectionError}</span>
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Dismiss connection error"
            onClick={onClearConnectionError}
          >
            <X className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}

      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        nodesDraggable={isEditable}
        nodesConnectable={isEditable}
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onConnect={handleConnect}
        onNodeClick={handleNodeClick}
        onEdgeClick={handleEdgeClick}
        onPaneClick={onClearSelection}
        fitView={graph.nodes.length > 0}
        fitViewOptions={FIT_VIEW_OPTIONS}
        elevateEdgesOnSelect={false}
        deleteKeyCode={null}
        minZoom={0.25}
        maxZoom={1.75}
        className="bg-[var(--bg)]"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.25} color="#D6D9E4" />
        <Controls
          showInteractive={false}
          className="!border-[var(--border)] !shadow-[var(--shadow-control)]"
        />
        {graph.nodes.length > 0 && !hideMiniMap ? (
          <MiniMap
            pannable
            zoomable
            className="!hidden !rounded-[8px] !border !border-[var(--border)] !bg-[var(--surface)] sm:!block"
            nodeColor={resolveMiniMapNodeColor}
          />
        ) : null}
      </ReactFlow>

      {graph.nodes.length === 0 && isEditable ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
          <div className="pointer-events-auto w-full max-w-[420px]">
            <EmptyState
              icon={Workflow}
              title="Empty workflow canvas"
              description="Add a trigger node (Manual Trigger or Webhook Trigger) to start building your workflow graph."
              action={
                <Button variant="primary" onClick={onOpenNodePicker}>
                  <Plus aria-hidden="true" />
                  <span>Add first node</span>
                </Button>
              }
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
