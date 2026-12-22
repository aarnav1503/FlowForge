import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { AlertTriangle, Ban, CheckCircle2, Clock, HelpCircle, Loader2, Minus, XCircle } from "lucide-react";
import { memo } from "react";
import type { ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";
import type { NodeExecutionDto } from "@/features/executions";
import type { SimulationNodeResultDto } from "@/features/simulation";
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
  isSimulateMode: boolean;
  isRunsMode: boolean;
  simulationResult?: SimulationNodeResultDto;
  nodeExecution?: NodeExecutionDto;
}

export type EditorFlowNode = Node<EditorFlowNodeData, "workflowNode">;

function getSimNodeBadge(result: SimulationNodeResultDto | undefined) {
  if (!result) {
    return null;
  }
  switch (result.status) {
    case "COMPLETED":
      return {
        label: "Simulated",
        icon: CheckCircle2,
        borderClass: "border-[var(--information)]",
        badgeClass: "border-[var(--information-border)] text-[var(--information)]",
        faded: false,
      };
    case "FAILED":
      return {
        label: "Failed",
        icon: XCircle,
        borderClass: "border-[var(--error)] bg-[#fff8f8]",
        badgeClass: "border-[var(--error-border)] text-[var(--error)]",
        faded: false,
      };
    case "SKIPPED":
      return {
        label: "Skipped",
        icon: Minus,
        borderClass: "border-[var(--border)]",
        badgeClass: "border-[var(--border)] text-[var(--text-secondary)]",
        faded: true,
      };
    case "UNSUPPORTED":
      return {
        label: "Unsupported",
        icon: AlertTriangle,
        borderClass: "border-[var(--warning-border)]",
        badgeClass: "border-[var(--warning-border)] text-[var(--warning)]",
        faded: false,
      };
    case "RUNNING":
      return {
        label: "Running",
        icon: Loader2,
        borderClass: "border-[var(--information)] ring-2 ring-[var(--information-border)]",
        badgeClass: "border-[var(--information-border)] text-[var(--information)]",
        faded: false,
      };
    default:
      return {
        label: "Pending",
        icon: Clock,
        borderClass: "border-[var(--border)]",
        badgeClass: "border-[var(--border)] text-[var(--text-secondary)]",
        faded: false,
      };
  }
}

function getLiveNodeBadge(result: NodeExecutionDto | undefined) {
  if (!result) {
    return null;
  }
  switch (result.status) {
    case "COMPLETED":
      return {
        label: "Succeeded",
        icon: CheckCircle2,
        borderClass: "border-[var(--success)]",
        badgeClass: "border-[var(--success-border)] text-[var(--success)]",
        faded: false,
      };
    case "FAILED":
      return {
        label: "Failed",
        icon: XCircle,
        borderClass: "border-[var(--error)] bg-[#fff8f8]",
        badgeClass: "border-[var(--error-border)] text-[var(--error)]",
        faded: false,
      };
    case "WAITING":
      return {
        label: "Waiting",
        icon: Clock,
        borderClass: "border-[var(--warning-border)]",
        badgeClass: "border-[var(--warning-border)] text-[var(--warning)]",
        faded: false,
      };
    case "RUNNING":
      return {
        label: "Running",
        icon: Loader2,
        borderClass: "border-[var(--accent)] ring-2 ring-[var(--accent-subtle)]",
        badgeClass: "border-[var(--accent)] text-[var(--accent)]",
        faded: false,
      };
    case "SKIPPED":
      return {
        label: "Skipped",
        icon: Minus,
        borderClass: "border-[var(--border)]",
        badgeClass: "border-[var(--border)] text-[var(--text-secondary)]",
        faded: true,
      };
    case "CANCELLED":
      return {
        label: "Cancelled",
        icon: Ban,
        borderClass: "border-[var(--border)]",
        badgeClass: "border-[var(--border)] text-[var(--text-secondary)]",
        faded: true,
      };
    default:
      return {
        label: "Pending",
        icon: Clock,
        borderClass: "border-[var(--border)]",
        badgeClass: "border-[var(--border)] text-[var(--text-secondary)]",
        faded: false,
      };
  }
}

export const WorkflowCanvasNode = memo(function WorkflowCanvasNode({
  data,
  selected,
}: NodeProps<EditorFlowNode>) {
  const {
    workflowNode,
    issues,
    isUnknown,
    isSimulateMode,
    isRunsMode,
    simulationResult,
    nodeExecution,
  } = data;
  const manifest = getNodeManifest(workflowNode.type, workflowNode.version);
  const category = VISUAL_CATEGORY_STYLES[getVisualCategory(workflowNode.type)];
  const Icon = isUnknown ? HelpCircle : getNodeIcon(manifest?.icon);
  const statusMeta = getNodeConfigStatus(workflowNode, issues, isUnknown);
  const simBadge = isSimulateMode ? getSimNodeBadge(simulationResult) : null;
  const liveBadge = isRunsMode ? getLiveNodeBadge(nodeExecution) : null;

  const title = workflowNode.label || manifest?.displayName || workflowNode.type;
  const subtitle = getNodeSubtitle(workflowNode);

  const inputs = manifest?.inputs ?? [];
  const outputs = manifest?.outputs ?? [];

  const isReadOnlyMode = isSimulateMode || isRunsMode;
  const showDesignBadge = !isReadOnlyMode && statusMeta.status !== "configured";
  const designIsError = statusMeta.status === "invalid" || statusMeta.status === "unsupported";
  const DesignStatusIcon = statusMeta.icon;
  const SimStatusIcon = simBadge?.icon;
  const LiveStatusIcon = liveBadge?.icon;

  return (
    <div
      data-node-id={workflowNode.id}
      data-node-type={workflowNode.type}
      data-config-status={statusMeta.status}
      data-sim-status={simulationResult?.status ?? undefined}
      data-exec-status={nodeExecution?.status ?? undefined}
      className={cn(
        "relative flex h-[68px] w-[240px] items-center gap-3 rounded-[8px] border bg-[var(--surface)] px-3 text-left shadow-[var(--shadow-control)] transition-colors",
        isSimulateMode
          ? simBadge
            ? cn(simBadge.borderClass, simBadge.faded && "opacity-50")
            : "border-[#D9DCE6] opacity-75"
          : isRunsMode
            ? liveBadge
              ? cn(liveBadge.borderClass, liveBadge.faded && "opacity-55")
              : "border-[#D9DCE6] opacity-80"
            : designIsError
              ? "border-[var(--error)] bg-[#fff8f8]"
              : statusMeta.status === "incomplete"
                ? "border-[var(--warning-border)]"
                : "border-[#D9DCE6] hover:border-[var(--border-control)]",
        isSimulateMode && simulationResult?.status === "COMPLETED" && "border-dashed",
        isSimulateMode && simulationResult?.status === "SKIPPED" && "opacity-50",
        selected && "border-[var(--accent)] outline-2 outline-offset-[3px] outline-[var(--accent)]",
        !isReadOnlyMode && workflowNode.disabled && "opacity-60",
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
            isConnectable={!isReadOnlyMode}
            style={{ left: `${leftPercent}%` }}
            title={`Input: ${port.label} (${port.dataType})`}
            className="!size-2.5 !border-2 !border-[var(--surface)] !bg-[var(--border-control)] hover:!bg-[var(--accent)]"
          />
        );
      })}

      {/* Floating semantic badge */}
      {simBadge && SimStatusIcon ? (
        <span
          className={cn(
            "absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium",
            simBadge.badgeClass,
          )}
        >
          <SimStatusIcon
            className={cn(
              "size-3 shrink-0",
              simulationResult?.status === "RUNNING" && "animate-spin",
            )}
            aria-hidden="true"
          />
          <span>{simBadge.label}</span>
        </span>
      ) : liveBadge && LiveStatusIcon ? (
        <span
          className={cn(
            "absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium",
            liveBadge.badgeClass,
          )}
        >
          <LiveStatusIcon
            className={cn(
              "size-3 shrink-0",
              nodeExecution?.status === "RUNNING" && "animate-spin",
            )}
            aria-hidden="true"
          />
          <span>{liveBadge.label}</span>
        </span>
      ) : showDesignBadge ? (
        <span
          className={cn(
            "absolute -top-[11px] right-2 inline-flex items-center gap-1 rounded-[4px] border bg-[var(--surface)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium",
            designIsError
              ? "border-[var(--error-border)] text-[var(--error)]"
              : "border-[var(--warning-border)] text-[var(--warning)]",
          )}
        >
          <DesignStatusIcon className="size-3 shrink-0" aria-hidden="true" />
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
              isConnectable={!isReadOnlyMode}
              style={{ left: `${leftPercent}%` }}
              title={`Output: ${port.label} (${port.dataType})`}
              className="!size-2.5 !border-2 !border-[var(--surface)] !bg-[var(--border-control)] hover:!bg-[var(--accent)]"
            />
            {outputs.length > 1 ? (
              <span
                style={{ left: `${leftPercent}%` }}
                className="pointer-events-none absolute -bottom-[20px] z-10 -translate-x-1/2 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1 font-mono text-[12px] leading-[14px] text-[var(--text-secondary)] shadow-[0_1px_2px_rgba(21,25,35,0.06)]"
              >
                {port.label}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
});
