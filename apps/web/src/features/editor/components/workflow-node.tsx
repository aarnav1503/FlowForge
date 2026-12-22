import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { AlertTriangle, HelpCircle, XCircle } from "lucide-react";
import type { WorkflowNode } from "@flowforge/workflow-schema";
import { cn } from "@/lib/utils";
import { getNodeSubtitle } from "../graph-utils";
import {
  VISUAL_CATEGORY_STYLES,
  getNodeIcon,
  getNodeManifest,
  getVisualCategory,
} from "../node-catalog";

export interface EditorFlowNodeData extends Record<string, unknown> {
  workflowNode: WorkflowNode;
  errorCount: number;
  warningCount: number;
  isUnknown: boolean;
}

export type EditorFlowNode = Node<EditorFlowNodeData, "workflowNode">;

export function WorkflowCanvasNode({ data, selected }: NodeProps<EditorFlowNode>) {
  const { workflowNode, errorCount, warningCount, isUnknown } = data;
  const manifest = getNodeManifest(workflowNode.type, workflowNode.version);
  const categoryKey = getVisualCategory(workflowNode.type);
  const category = VISUAL_CATEGORY_STYLES[categoryKey];
  const Icon = isUnknown ? HelpCircle : getNodeIcon(manifest?.icon);

  const title = workflowNode.label || manifest?.displayName || workflowNode.type;
  const subtitle = getNodeSubtitle(workflowNode);

  const inputs = manifest?.inputs ?? [];
  const outputs = manifest?.outputs ?? [];

  const hasError = errorCount > 0 || isUnknown;
  const hasWarning = !hasError && warningCount > 0;

  return (
    <div
      data-node-id={workflowNode.id}
      data-node-type={workflowNode.type}
      className={cn(
        "relative flex h-[68px] w-[240px] items-center gap-3 rounded-[8px] border bg-[var(--surface)] px-3 text-left shadow-[var(--shadow-control)] transition-colors",
        hasError
          ? "border-[var(--error)] bg-[#fff8f8]"
          : "border-[#D9DCE6] hover:border-[var(--border-control)]",
        selected && "border-[var(--accent)] outline-2 outline-offset-[3px] outline-[var(--accent)]",
        workflowNode.disabled && "opacity-60",
      )}
    >
      {/* Input handles (top edge, evenly spaced across node width) */}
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

      {/* Semantic status badge (floating top-right, colour + icon + text) */}
      {hasError ? (
        <span className="absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border border-[var(--error-border)] bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium text-[var(--error)]">
          <XCircle className="size-3 shrink-0" aria-hidden="true" />
          <span>{isUnknown ? "Unsupported" : `${errorCount} error${errorCount === 1 ? "" : "s"}`}</span>
        </span>
      ) : hasWarning ? (
        <span className="absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border border-[var(--warning-border)] bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium text-[var(--warning)]">
          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          <span>{`${warningCount} warning${warningCount === 1 ? "" : "s"}`}</span>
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

      {/* Output handles (bottom edge, evenly spaced; show branch labels for multi-output nodes like Condition) */}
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
