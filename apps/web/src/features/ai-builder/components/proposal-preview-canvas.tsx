import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMemo } from "react";
import type { ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";
import { WorkflowCanvasNode, type EditorFlowNode } from "@/features/editor/components/workflow-node";
import { getNodeManifest } from "@/features/editor/node-catalog";
import type { AiValidationIssueDto, AiWorkflowProposalDto } from "../types";

const nodeTypes: NodeTypes = {
  workflowNode: WorkflowCanvasNode,
};

export interface ProposalPreviewCanvasProps {
  proposal: AiWorkflowProposalDto;
  validationErrors: AiValidationIssueDto[];
  validationWarnings: AiValidationIssueDto[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
}

function toWorkflowNodeForPreview(
  raw: Record<string, unknown>,
  index: number,
): { node: WorkflowNode; isUnknown: boolean } {
  const id = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : `node_${index + 1}`;
  const type = typeof raw.type === "string" && raw.type.length > 0 ? raw.type : "unknown";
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
    node: { id, type, version, label, position, config } as WorkflowNode,
    isUnknown,
  };
}

function toValidationIssue(issue: AiValidationIssueDto): ValidationIssue {
  return {
    code: issue.code,
    severity: issue.severity,
    message: issue.message,
    nodeId: issue.nodeId,
    edgeId: issue.edgeId,
    fieldPath: issue.path,
  };
}

/**
 * Strictly read-only React Flow preview of an AI-generated draft proposal.
 * Never mutates proposal.graph or auto-saves edits.
 */
export function ProposalPreviewCanvas({
  proposal,
  validationErrors,
  validationWarnings,
  selectedNodeId,
  onSelectNode,
}: ProposalPreviewCanvasProps) {
  const { flowNodes, flowEdges } = useMemo(() => {
    const issuesByNode = new Map<string, ValidationIssue[]>();
    for (const err of validationErrors) {
      if (!err.nodeId) continue;
      const list = issuesByNode.get(err.nodeId) ?? [];
      list.push(toValidationIssue(err));
      issuesByNode.set(err.nodeId, list);
    }
    for (const warn of validationWarnings) {
      if (!warn.nodeId) continue;
      const list = issuesByNode.get(warn.nodeId) ?? [];
      list.push(toValidationIssue(warn));
      issuesByNode.set(warn.nodeId, list);
    }

    const nodes: EditorFlowNode[] = proposal.graph.nodes.map((raw, index) => {
      const { node, isUnknown } = toWorkflowNodeForPreview(raw, index);
      return {
        id: node.id,
        type: "workflowNode",
        position: node.position,
        selected: node.id === selectedNodeId,
        draggable: false,
        data: {
          workflowNode: node,
          issues: issuesByNode.get(node.id) ?? [],
          isUnknown,
          isSimulateMode: false,
          isRunsMode: false,
        },
      };
    });

    const edges: Edge[] = proposal.graph.edges.map((raw, index) => {
      const id = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : `edge_${index + 1}`;
      const source = typeof raw.source === "string" ? raw.source : "";
      const target = typeof raw.target === "string" ? raw.target : "";
      const sourceHandle = typeof raw.sourceHandle === "string" ? raw.sourceHandle : "output";
      const targetHandle = typeof raw.targetHandle === "string" ? raw.targetHandle : "input";

      return {
        id,
        source,
        target,
        sourceHandle,
        targetHandle,
        label: typeof raw.label === "string" ? raw.label : undefined,
        style: { stroke: "#8A91A3", strokeWidth: 1.75 },
      };
    });

    return { flowNodes: nodes, flowEdges: edges };
  }, [proposal.graph.edges, proposal.graph.nodes, selectedNodeId, validationErrors, validationWarnings]);

  return (
    <div
      aria-label="Generated workflow preview canvas"
      className="relative h-[420px] w-full overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg)] lg:h-[520px]"
    >
      <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 rounded-[4px] border border-[var(--border)] bg-[var(--surface)]/95 px-2 py-0.5 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]">
        Read-only preview · Not saved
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
  );
}
