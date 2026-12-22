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
import { useCallback, useMemo, useState } from "react";
import type { WorkflowDefinitionV1 } from "@flowforge/workflow-schema";
import { EmptyState } from "@/components/feedback";
import { Button, IconButton } from "@/components/ui";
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

export interface EditorCanvasProps {
  graph: WorkflowDefinitionV1;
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
}

export function EditorCanvas({
  graph,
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
}: EditorCanvasProps) {
  // Smooth in-flight drag overlay; canonical graph updates cleanly on drag stop (1 undo step per drag).
  const [dragPositions, setDragPositions] = useState<Map<string, { x: number; y: number }>>(
    () => new Map(),
  );

  const flowNodes: EditorFlowNode[] = useMemo(() => {
    return graph.nodes.map((node) => {
      const nodeIssues = validation.issuesByNodeId.get(node.id) ?? [];
      const errorCount = nodeIssues.filter((i) => i.severity === "error").length;
      const warningCount = nodeIssues.filter((i) => i.severity === "warning").length;
      const draggingPos = dragPositions.get(node.id);

      return {
        id: node.id,
        type: "workflowNode",
        position: draggingPos ?? node.position,
        selected: node.id === selectedNodeId,
        data: {
          workflowNode: node,
          errorCount,
          warningCount,
          isUnknown: validation.unknownNodeIds.has(node.id),
        },
      };
    });
  }, [dragPositions, graph.nodes, selectedNodeId, validation.issuesByNodeId, validation.unknownNodeIds]);

  const flowEdges: Edge[] = useMemo(() => {
    return graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourceHandle: edge.sourceHandle,
      target: edge.target,
      targetHandle: edge.targetHandle,
      label: edge.label,
      selected: edge.id === selectedEdgeId,
      style: {
        stroke: edge.id === selectedEdgeId ? "#625BF6" : "#8A91A3",
        strokeWidth: edge.id === selectedEdgeId ? 2.5 : 1.75,
      },
    }));
  }, [graph.edges, selectedEdgeId]);

  const handleNodeDrag: OnNodeDrag<EditorFlowNode> = useCallback((_, node, nodes) => {
    const dragged = nodes.length > 0 ? nodes : [node];
    setDragPositions((prev) => {
      const next = new Map(prev);
      for (const n of dragged) {
        next.set(n.id, n.position);
      }
      return next;
    });
  }, []);

  const handleNodeDragStop: OnNodeDrag<EditorFlowNode> = useCallback(
    (_, node, nodes) => {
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
    [onMoveNodes],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      onConnect(connection);
    },
    [onConnect],
  );

  return (
    <div className="relative h-full min-h-[360px] w-full flex-1 bg-[var(--bg)]">
      {connectionError ? (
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
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onConnect={handleConnect}
        onNodeClick={(_, node) => onSelectNode(node.id)}
        onEdgeClick={(_, edge) => onSelectEdge(edge.id)}
        onPaneClick={onClearSelection}
        fitView={graph.nodes.length > 0}
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        deleteKeyCode={null}
        minZoom={0.25}
        maxZoom={1.75}
        className="bg-[var(--bg)]"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.25} color="#D6D9E4" />
        <Controls showInteractive={false} className="!border-[var(--border)] !shadow-[var(--shadow-control)]" />
        {graph.nodes.length > 0 ? (
          <MiniMap
            pannable
            zoomable
            className="!hidden !rounded-[8px] !border !border-[var(--border)] !bg-[var(--surface)] sm:!block"
            nodeColor={(n) => {
              const wfNode = (n.data as EditorFlowNodeData | undefined)?.workflowNode;
              if (!wfNode) return "#C3C8D6";
              return n.selected
                ? "#625BF6"
                : VISUAL_CATEGORY_STYLES[getVisualCategory(wfNode.type)].color;
            }}
          />
        ) : null}
      </ReactFlow>

      {graph.nodes.length === 0 ? (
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
