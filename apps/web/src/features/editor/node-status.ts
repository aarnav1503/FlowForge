import type { ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";
import { AlertTriangle, CheckCircle2, CircleDashed, HelpCircle, XCircle, type LucideIcon } from "lucide-react";
import type { StatusTone } from "@/components/ui";
import { getNodeManifest } from "./node-catalog";

export type NodeConfigStatus = "configured" | "incomplete" | "invalid" | "unsupported";

export interface NodeConfigStatusMeta {
  status: NodeConfigStatus;
  tone: StatusTone;
  label: string;
  icon: LucideIcon;
  detail: string;
}

/**
 * Computes canonical configuration status strictly from manifest registration,
 * Zod validation issues, and genuine required-setup rules (never just non-empty config).
 */
export function getNodeConfigStatus(
  node: WorkflowNode,
  issues: ValidationIssue[],
  isUnknown: boolean,
): NodeConfigStatusMeta {
  if (isUnknown) {
    return {
      status: "unsupported",
      tone: "error",
      label: "Unsupported",
      icon: HelpCircle,
      detail: "Node type or version is not registered in the canonical catalog.",
    };
  }

  const errorIssues = issues.filter((issue) => issue.severity === "error");
  if (errorIssues.length > 0) {
    return {
      status: "invalid",
      tone: "error",
      label: `Invalid (${errorIssues.length})`,
      icon: XCircle,
      detail: errorIssues[0]!.message,
    };
  }

  const cfg = node.config ?? {};
  const manifest = getNodeManifest(node.type, node.version);

  // Genuine incomplete-configuration checks per canonical manifest contract:
  if (node.type === "http_request") {
    const url = typeof cfg.url === "string" ? cfg.url.trim() : "";
    if (!url) {
      return {
        status: "incomplete",
        tone: "warning",
        label: "Incomplete",
        icon: AlertTriangle,
        detail: "Destination URL is not set.",
      };
    }
  }

  if (node.type === "condition") {
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [];
    if (rules.length === 0) {
      return {
        status: "incomplete",
        tone: "warning",
        label: "Incomplete",
        icon: AlertTriangle,
        detail: "Add at least one condition rule.",
      };
    }
  }

  if (node.type === "transform") {
    const mappings = Array.isArray(cfg.mappings) ? cfg.mappings : [];
    if (mappings.length === 0) {
      return {
        status: "incomplete",
        tone: "warning",
        label: "Incomplete",
        icon: AlertTriangle,
        detail: "Add at least one field mapping.",
      };
    }
  }

  const warningIssues = issues.filter((issue) => issue.severity === "warning");
  if (warningIssues.length > 0) {
    return {
      status: "incomplete",
      tone: "warning",
      label: `${warningIssues.length} warning${warningIssues.length === 1 ? "" : "s"}`,
      icon: AlertTriangle,
      detail: warningIssues[0]!.message,
    };
  }

  return {
    status: "configured",
    tone: "success",
    label: manifest ? "Configured" : "Ready",
    icon: manifest ? CheckCircle2 : CircleDashed,
    detail: "Configuration passes canonical schema validation.",
  };
}

/**
 * Extracts issues matching a specific field path prefix (e.g. `config.url` or `config.duration`).
 */
export function getFieldIssues(issues: ValidationIssue[], fieldPath: string): ValidationIssue[] {
  return issues.filter(
    (issue) =>
      issue.fieldPath === fieldPath ||
      (issue.fieldPath !== undefined && issue.fieldPath.startsWith(`${fieldPath}.`)),
  );
}
