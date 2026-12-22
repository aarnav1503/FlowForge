import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { HelpCircle, Minus, Pencil, Plus } from "lucide-react";
import { memo, useCallback, useMemo } from "react";
import { cn } from "@/lib/utils";
import {
  VISUAL_CATEGORY_STYLES,
  getNodeIcon,
  getNodeManifest,
  getVisualCategory,
} from "@/features/editor/node-catalog";
import type { DiffChangeKind, GraphDiffResult } from "../proposal-diff";

interface DiffNodeData extends Record<string, unknown> {
  nodeId: string;
  nodeType: string;
  version: number;
  label: string;
  kind: DiffChangeKind;
  subtitle: string;
  inputs: Array<{ id: string; label: string }>;
  outputs: Array<{ id: string; label: string }>;
}

type DiffFlowNode = Node<DiffNodeData, "diffNode">;

const KIND_STYLE: Record<
  DiffChangeKind,
  { border: string; badge: string; label: string; icon: typeof Plus | null; faded?: boolean }
> = {
  ADDED: {
    border: "border-[var(--success)] bg-[#f4fbf7]",
    badge: "border-[var(--success-border)] text-[var(--success)]",
    label: "Added",
    icon: Plus,
  },
  MODIFIED: {
    border: "border-[var(--warning)] bg-[#fffaf0]",
    badge: "border-[var(--warning-border)] text-[var(--warning)]",
    label: "Modified",
    icon: Pencil,
  },
  REMOVED: {
    border: "border-[var(--error)] border-dashed bg-[#fff5f6]",
    badge: "border-[var(--error-border)] text-[var(--error)]",
    label: "Removed",
    icon: Minus,
    faded: true,
  },
  UNCHANGED: {
    border: "border-[#D9DCE6] bg-[var(--surface)]",
    badge: "",
    label: "",
    icon: null,
  },
};

const FIT_VIEW_OPTIONS = { padding: 0.25, maxZoom: 1 } as const;

const DiffCanvasNode = memo(function DiffCanvasNode({ data, selected }: NodeProps<DiffFlowNode>) {
  const style = KIND_STYLE[data.kind];
  const manifest = getNodeManifest(data.nodeType, data.version);
  const category = VISUAL_CATEGORY_STYLES[getVisualCategory(data.nodeType)];
  const Icon = manifest ? getNodeIcon(manifest.icon) : HelpCircle;
  const BadgeIcon = style.icon;

  return (
    <div
      data-diff-node-id={data.nodeId}
      data-diff-kind={data.kind}
      className={cn(
        "relative flex h-[68px] w-[240px] items-center gap-3 rounded-[8px] border px-3 text-left shadow-[var(--shadow-control)]",
        style.border,
        style.faded && "opacity-75",
        selected && "outline-2 outline-offset-[3px] outline-[var(--accent)]",
      )}
    >
      {data.inputs.map((port, i) => (
        <Handle
          key={port.id}
          id={port.id}
          type="target"
          position={Position.Top}
          isConnectable={false}
          style={{ left: `${((i + 1) / (data.inputs.length + 1)) * 100}%` }}
          className="!size-2.5 !border-2 !border-[var(--surface)] !bg-[var(--border-control)]"
        />
      ))}

      {BadgeIcon ? (
        <span
          className={cn(
            "absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium",
            style.badge,
          )}
        >
          <BadgeIcon className="size-3 shrink-0" aria-hidden="true" />
          <span>{style.label}</span>
        </span>
      ) : null}

      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center rounded-[6px]"
        style={{
          color: manifest ? category.color : "var(--text-secondary)",
          backgroundColor: manifest ? category.background : "var(--surface-hover)",
        }}
      >
        <Icon className="size-4" />
      </span>

      <div className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "truncate text-[13px] leading-[18px] font-medium text-[var(--text)]",
            data.kind === "REMOVED" && "line-through",
          )}
        >
          {data.label}
        </span>
        <span className="truncate font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
          {data.subtitle}
        </span>
      </div>

      {data.outputs.map((port, i) => (
        <Handle
          key={port.id}
          id={port.id}
          type="source"
          position={Position.Bottom}
          isConnectable={false}
          style={{ left: `${((i + 1) / (data.outputs.length + 1)) * 100}%` }}
          className="!size-2.5 !border-2 !border-[var(--surface)] !bg-[var(--border-control)]"
        />
      ))}
    </div>
  );
});

const nodeTypes: NodeTypes = {
  diffNode: DiffCanvasNode,
};

export interface ProposalDiffCanvasProps {
  diff: GraphDiffResult;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
}

export function ProposalDiffCanvas({
  diff,
  selectedNodeId,
  onSelectNode,
}: ProposalDiffCanvasProps) {
  const { flowNodes, flowEdges } = useMemo(() => {
    const nodes: DiffFlowNode[] = diff.nodes.map((item, idx) => {
      const refNode = item.afterNode ?? item.beforeNode ?? {};
      const nodeType = typeof refNode.type === "string" ? refNode.type : "unknown";
      const version = typeof refNode.version === "number" ? refNode.version : 1;
      const label = typeof refNode.label === "string" ? refNode.label : nodeType;
      const manifest = getNodeManifest(nodeType, version);
      const rawPos = refNode.position as { x?: unknown; y?: unknown } | undefined;
      const position = {
        x: typeof rawPos?.x === "number" && Number.isFinite(rawPos.x) ? rawPos.x : 180,
        y: typeof rawPos?.y === "number" && Number.isFinite(rawPos.y) ? rawPos.y : 20 + idx * 120,
      };

      const subtitle =
        item.kind === "MODIFIED"
          ? `${item.configChanges.length} config · ${item.metaChanges.length} meta${item.positionChanged ? " · moved" : ""}`
          : `${nodeType}@v${version}`;

      return {
        id: item.id,
        type: "diffNode",
        position,
        selected: item.id === selectedNodeId,
        draggable: false,
        data: {
          nodeId: item.id,
          nodeType,
          version,
          label,
          kind: item.kind,
          subtitle,
          inputs: manifest?.inputs ?? [{ id: "input", label: "Input" }],
          outputs: manifest?.outputs ?? [{ id: "output", label: "Output" }],
        },
      };
    });

    const edges: Edge[] = diff.edges.map((item) => {
      const ref = item.afterEdge ?? item.beforeEdge ?? {};
      const source = typeof ref.source === "string" ? ref.source : "";
      const target = typeof ref.target === "string" ? ref.target : "";
      const sourceHandle = typeof ref.sourceHandle === "string" ? ref.sourceHandle : "output";
      const targetHandle = typeof ref.targetHandle === "string" ? ref.targetHandle : "input";

      return {
        id: item.id,
        source,
        target,
        sourceHandle,
        targetHandle,
        style:
          item.kind === "ADDED"
            ? { stroke: "#147A4D", strokeWidth: 2.5 }
            : item.kind === "REMOVED"
              ? { stroke: "#BC2F3B", strokeWidth: 2, strokeDasharray: "6 5", opacity: 0.8 }
              : item.kind === "MODIFIED"
                ? { stroke: "#8F5A00", strokeWidth: 2.25 }
                : { stroke: "#8A91A3", strokeWidth: 1.5 },
      };
    });

    return { flowNodes: nodes, flowEdges: edges };
  }, [diff.edges, diff.nodes, selectedNodeId]);

  const handleNodeClick = useCallback(
    (_: unknown, node: DiffFlowNode) => {
      onSelectNode(node.id);
    },
    [onSelectNode],
  );

  const handlePaneClick = useCallback(() => {
    onSelectNode(null);
  }, [onSelectNode]);

  return (
    <div
      aria-label="Visual graph diff canvas"
      className="relative h-[440px] w-full overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg)] lg:h-[540px]"
    >
      {/* Semantic diff legend */}
      <div
        role="note"
        aria-label="Graph diff legend"
        className="absolute top-2.5 left-2.5 z-10 flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)]/95 px-2.5 py-1 text-[12px] leading-[16px]"
      >
        <span className="inline-flex items-center gap-1 text-[var(--success)]">
          <span className="size-2.5 rounded-[2px] border border-[var(--success)] bg-[#e8f7ef]" />
          Added
        </span>
        <span className="inline-flex items-center gap-1 text-[var(--warning)]">
          <span className="size-2.5 rounded-[2px] border border-[var(--warning)] bg-[#fff6e0]" />
          Modified
        </span>
        <span className="inline-flex items-center gap-1 text-[var(--error)]">
          <span className="size-2.5 rounded-[2px] border border-dashed border-[var(--error)] bg-[#ffebee]" />
          Removed
        </span>
        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
          <span className="size-2.5 rounded-[2px] border border-[#D9DCE6] bg-[var(--surface)]" />
          Unchanged
        </span>
      </div>

      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elevateEdgesOnSelect={false}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        fitView={flowNodes.length > 0}
        fitViewOptions={FIT_VIEW_OPTIONS}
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
  );
}
