import type { NodeManifest } from "@flowforge/node-sdk/manifest";
import type { ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";

export interface NodeConfigFormProps {
  node: WorkflowNode;
  manifest?: NodeManifest;
  issues: ValidationIssue[];
  workflowId?: string;
  patchConfig: (patch: Record<string, unknown>) => void;
}
