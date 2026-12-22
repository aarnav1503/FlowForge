import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { HelpCircle } from "lucide-react";
import type { ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";
import { cn } from "@/lib/utils";
import { getNodeSubtitle } from "../graph-utils";
import {
  VISUAL_CATEGORY_STYLES,
  getNodeIcon,
  getNodeManifest,
  getVisualCategory,
} from "../node-catalog";
import { getNodeConfigStatus } from "../node-status";

export interface EditorFlowNodeData extends Record<string, unknown> {
  workflowNode: WorkflowNode;
  issues: ValidationIssue[];
  isUnknown: boolean;
}

export type EditorFlowNode = Node<EditorFlowNodeData, "workflowNode">;

export function WorkflowCanvasNode({ data, selected }: NodeProps<EditorFlowNode>) {
  const { workflowNode, issues, isUnknown } = data;
  const manifest = getNodeManifest(workflowNode.type, workflowNode.version);
  const category = VISUAL_CATEGORY_STYLES[getVisualCategory(workflowNode.type)];
  const Icon = isUnknown ? HelpCircle : getNodeIcon(manifest?.icon);
  const statusMeta = getNodeConfigStatus(workflowNode, issues, isUnknown);
  const StatusIcon = statusMeta.icon;

  const title = workflowNode.label || manifest?.displayName || workflowNode.type;
  const subtitle = getNodeSubtitle(workflowNode);

  const inputs = manifest?.inputs ?? [];
  const outputs = manifest?.outputs ?? [];

  const showFloatingBadge = statusMeta.status !== "configured";
  const isError = statusMeta.status === "invalid" || statusMeta.status === "unsupported";

  return (
    <div
      data-node-id={workflowNode.id}
      data-node-type={workflowNode.type}
      data-config-status={statusMeta.status}
      className={cn(
        "relative flex h-[68px] w-[240px] items-center gap-3 rounded-[8px] border bg-[var(--surface)] px-3 text-left shadow-[var(--shadow-control)] transition-colors",
        isError
          ? "border-[var(--error)] bg-[#fff8f8]"
          : statusMeta.status === "incomplete"
            ? "border-[var(--warning-border)]"
            : "border-[#D9DCE6] hover:border-[var(--border-control)]",
        selected && "border-[var(--accent)] outline-2 outline-offset-[3px] outline-[var(--accent)]",
        workflowNode.disabled && "opacity-60",
      )}
    >
      {/* Input handles */}
      {inputs.map((port, index) => {
        const leftPercent = ((index + 1) / (inputs.length + 1)) * 100;
        return (
          <Handle
            key={port.id}
            id={port.id}
            type="target"
            position={Position.Top}
            style={{ left: `${leftPercent}%` }}
            title={`Input: ${port.label} (${port.dataType})`}
            className="!size-2.5 !border-2 !border-[var(--surface)] !bg-[var(--border-control)] hover:!bg-[var(--accent)]"
          />
        );
      })}

      {/* Semantic status badge for incomplete / invalid / unsupported nodes */}
      {showFloatingBadge ? (
        <span
          className={cn(
            "absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium",
            isError
              ? "border-[var(--error-border)] text-[var(--error)]"
              : "border-[var(--warning-border)] text-[var(--warning)]",
          )}
        >
          <StatusIcon className="size-3 shrink-0" aria-hidden="true" />
          <span>{statusMeta.label}</span>
        </span>
      ) : null}

      {/* Category icon */}
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center rounded-[6px]"
        style={{
          color: isUnknown ? "var(--text-secondary)" : category.color,
          backgroundColor: isUnknown ? "var(--surface-hover)" : category.background,
        }}
      >
        <Icon className="size-4" />
      </span>

      {/* Title & technical subtitle */}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] leading-[18px] font-medium text-[var(--text)]">
          {title}
        </span>
        <span className="truncate font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
          {subtitle}
        </span>
      </div>

      {/* Output handles */}
      {outputs.map((port, index) => {
        const leftPercent = ((index + 1) / (outputs.length + 1)) * 100;
        return (
          <div key={port.id}>
            <Handle
              id={port.id}
              type="source"
              position={Position.Bottom}
              style={{ left: `${leftPercent}%` }}
              title={`Output: ${port.label} (${port.dataType})`}
              className="!size-2.5 !border-2 !border-[var(--surface)] !bg-[var(--border-control)] hover:!bg-[var(--accent)]"
            />
            {outputs.length > 1 ? (
              <span
                style={{ left: `${leftPercent}%` }}
                className="pointer-events-none absolute -bottom-[18px] -translate-x-1/2 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1 font-mono text-[12px] leading-[14px] text-[var(--text-secondary)]"
              >
                {port.label}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
