import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { AlertTriangle, XCircle } from "lucide-react";
import { useMemo } from "react";
import type { WorkflowNode } from "@flowforge/workflow-schema";
import { WorkflowCanvasNode, type EditorFlowNode } from "@/features/editor/components/workflow-node";
import { getNodeManifest } from "@/features/editor/node-catalog";
import type { SnapshotGraphInspection } from "../snapshot-utils";

const nodeTypes: NodeTypes = {
  workflowNode: WorkflowCanvasNode,
};

export interface VersionPreviewCanvasProps {
  inspection: SnapshotGraphInspection;
  versionNumber: number;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
}

export function VersionPreviewCanvas({
  inspection,
  versionNumber,
  selectedNodeId,
  onSelectNode,
}: VersionPreviewCanvasProps) {
  const { flowNodes, flowEdges } = useMemo(() => {
    if (!inspection.valid) {
      return { flowNodes: [], flowEdges: [] };
    }

    const nodes: EditorFlowNode[] = inspection.nodes.map((raw, index) => {
      const id =
        typeof raw.id === "string" && raw.id.trim().length > 0
          ? raw.id.trim()
          : `node_${index + 1}`;
      const type =
        typeof raw.type === "string" && raw.type.trim().length > 0
          ? raw.type.trim()
          : "unknown";
      const version = typeof raw.version === "number" ? raw.version : 1;
      const label = typeof raw.label === "string" ? raw.label : type;
      const rawPos = raw.position as { x?: unknown; y?: unknown } | undefined;
      const position = {
        x: typeof rawPos?.x === "number" && Number.isFinite(rawPos.x) ? rawPos.x : 180,
        y: typeof rawPos?.y === "number" && Number.isFinite(rawPos.y) ? rawPos.y : 20 + index * 120,
      };
      const config =
        raw.config && typeof raw.config === "object" && !Array.isArray(raw.config)
          ? (raw.config as Record<string, unknown>)
          : {};
      const isUnknown = !getNodeManifest(type, version);

      return {
        id,
        type: "workflowNode",
        position,
        selected: id === selectedNodeId,
        draggable: false,
        data: {
          workflowNode: { id, type, version, label, position, config } as WorkflowNode,
          issues: isUnknown
            ? [
                {
                  code: "UNKNOWN_NODE_TYPE",
                  severity: "warning",
                  message: `Node type "${type}@v${version}" is not in the current node catalogue.`,
                  nodeId: id,
                },
              ]
            : [],
          isUnknown,
          isSimulateMode: false,
          isRunsMode: false,
        },
      };
    });

    const edges: Edge[] = inspection.edges.map((raw, index) => {
      const id =
        typeof raw.id === "string" && raw.id.trim().length > 0
          ? raw.id.trim()
          : `edge_${index + 1}`;
      return {
        id,
        source: String(raw.source),
        target: String(raw.target),
        sourceHandle: typeof raw.sourceHandle === "string" ? raw.sourceHandle : "output",
        targetHandle: typeof raw.targetHandle === "string" ? raw.targetHandle : "input",
        label: typeof raw.label === "string" ? raw.label : undefined,
        style: { stroke: "#8A91A3", strokeWidth: 1.75 },
      };
    });

    return { flowNodes: nodes, flowEdges: edges };
  }, [inspection, selectedNodeId]);

  if (!inspection.valid) {
    return (
      <div
        role="alert"
        className="flex h-[320px] flex-col items-center justify-center gap-2 rounded-[8px] border border-[var(--error-border)] bg-[var(--error-subtle)] p-6 text-center text-[13px] text-[var(--error)]"
      >
        <XCircle className="size-5 shrink-0" aria-hidden="true" />
        <p className="font-semibold">Unable to render snapshot graph</p>
        <p className="max-w-[460px] text-[12px] text-[var(--text)]">
          {inspection.error ?? "The snapshot contains an invalid graph structure."}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {inspection.warnings.length > 0 || inspection.unknownNodeIds.length > 0 ? (
        <div
          role="note"
          className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] text-[var(--warning)]"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            {inspection.unknownNodeIds.length > 0 ? (
              <span>
                Unknown node type{inspection.unknownNodeIds.length === 1 ? "" : "s"} preserved for
                inspection: <code className="font-mono">{inspection.unknownNodeIds.join(", ")}</code>
              </span>
            ) : null}
            {inspection.warnings.map((w, idx) => (
              <span key={idx}>{w}</span>
            ))}
          </div>
        </div>
      ) : null}

      <div
        aria-label={`Read-only snapshot canvas for version ${versionNumber}`}
        className="relative h-[400px] w-full overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg)] lg:h-[480px]"
      >
        <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 rounded-[4px] border border-[var(--border)] bg-[var(--surface)]/95 px-2 py-0.5 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]">
          Read-only snapshot · v{versionNumber} (immutable)
        </div>

        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elevateEdgesOnSelect={false}
          onNodeClick={(_, node) => onSelectNode(node.id)}
          onPaneClick={() => onSelectNode(null)}
          fitView={flowNodes.length > 0}
          fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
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
        </ReactFlow>
      </div>
    </div>
  );
}
