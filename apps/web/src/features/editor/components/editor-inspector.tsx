import type { NodeRetryPolicy, ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";
import { HelpCircle, Plus, Trash2 } from "lucide-react";
import {
  Button,
  Input,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@/components/ui";
import {
  VISUAL_CATEGORY_STYLES,
  getNodeIcon,
  getNodeManifest,
  getVisualCategory,
} from "../node-catalog";
import { getNodeConfigStatus } from "../node-status";
import { FieldRow } from "./fields";
import { NodeExecutionPolicy } from "./node-execution-policy";
import { resolveNodeConfigForm } from "./node-forms/registry";

export interface EditorInspectorProps {
  workflowId?: string;
  node: WorkflowNode | null;
  issues: ValidationIssue[];
  isUnknown: boolean;
  onUpdateMeta: (
    nodeId: string,
    patch: { label?: string; description?: string; disabled?: boolean },
  ) => void;
  onUpdateConfig: (nodeId: string, config: Record<string, unknown>) => void;
  onUpdateExecutionPolicy: (
    nodeId: string,
    patch: { retryPolicy?: NodeRetryPolicy | undefined; timeoutMs?: number | undefined },
  ) => void;
  onDeleteNode: (nodeId: string) => void;
  onOpenNodePicker: () => void;
}

export function EditorInspector({
  workflowId,
  node,
  issues,
  isUnknown,
  onUpdateMeta,
  onUpdateConfig,
  onUpdateExecutionPolicy,
  onDeleteNode,
  onOpenNodePicker,
}: EditorInspectorProps) {
  if (!node) {
    return (
      <aside
        aria-label="Node inspector"
        className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--surface)] p-6 text-center"
      >
        <p className="ff-text-section-title text-[var(--text)]">No node selected</p>
        <p className="ff-text-supporting max-w-[240px] text-[var(--text-secondary)]">
          Select a node on the canvas to inspect and edit its configuration, or add a new node.
        </p>
        <Button variant="secondary" size="sm" onClick={onOpenNodePicker}>
          <Plus aria-hidden="true" />
          <span>Add node</span>
        </Button>
      </aside>
    );
  }

  const manifest = getNodeManifest(node.type, node.version);
  const category = VISUAL_CATEGORY_STYLES[getVisualCategory(node.type)];
  const Icon = isUnknown ? HelpCircle : getNodeIcon(manifest?.icon);
  const statusMeta = getNodeConfigStatus(node, issues, isUnknown);
  const FormComponent = isUnknown
    ? resolveNodeConfigForm("__unknown__")
    : resolveNodeConfigForm(node.type);

  // Always preserve unedited properties (including unknown keys) on node.config.
  const patchConfig = (patch: Record<string, unknown>) => {
    onUpdateConfig(node.id, { ...node.config, ...patch });
  };

  // Only show unmapped/general issues here so field-level errors aren't duplicated.
  const generalIssues = issues.filter(
    (issue) => !issue.fieldPath || !issue.fieldPath.startsWith("config."),
  );

  return (
    <aside
      aria-label="Node inspector"
      className="flex h-full min-h-0 flex-col bg-[var(--surface)]"
    >
      {/* Inspector header */}
      <div className="flex flex-col gap-2.5 border-b border-[var(--border)] p-4">
        <div className="flex items-start gap-3">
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
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="ff-text-section-title truncate text-[var(--text)]">
              {node.label || manifest?.displayName || node.type}
            </h2>
            <p className="truncate font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
              {node.type}@v{node.version} · {node.id}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={statusMeta.tone} icon={statusMeta.icon} label={statusMeta.label} />
          <span className="ff-text-supporting truncate text-[var(--text-secondary)]">
            {category.label}
          </span>
        </div>
      </div>

      {/* Tabbed configuration body */}
      <Tabs defaultValue="config" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="config">Configuration</TabsTrigger>
          <TabsTrigger value="policy">Policy &amp; Access</TabsTrigger>
        </TabsList>

        <TabsContent value="config" className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {generalIssues.length > 0 ? (
            <div className="flex flex-col gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5">
              {generalIssues.map((issue, idx) => (
                <p
                  key={`${issue.code}-${idx}`}
                  className={
                    issue.severity === "error"
                      ? "text-[12px] leading-[16px] text-[var(--error)]"
                      : "text-[12px] leading-[16px] text-[var(--warning)]"
                  }
                >
                  {issue.message}
                </p>
              ))}
            </div>
          ) : null}

          <div className="flex flex-col gap-3">
            <FieldRow htmlFor="node-label" label="Label">
              <Input
                id="node-label"
                value={node.label ?? ""}
                maxLength={80}
                placeholder={manifest?.displayName ?? node.type}
                onChange={(e) => onUpdateMeta(node.id, { label: e.target.value })}
              />
            </FieldRow>

            <FieldRow htmlFor="node-description" label="Description">
              <Textarea
                id="node-description"
                rows={2}
                value={node.description ?? ""}
                maxLength={500}
                placeholder="Optional note about this step"
                onChange={(e) => onUpdateMeta(node.id, { description: e.target.value })}
              />
            </FieldRow>
          </div>

          <div className="border-t border-[var(--border)] pt-4">
            <FormComponent
              node={node}
              manifest={manifest}
              issues={issues}
              workflowId={workflowId}
              patchConfig={patchConfig}
            />
          </div>
        </TabsContent>

        <TabsContent value="policy" className="flex-1 overflow-y-auto p-4">
          <NodeExecutionPolicy
            node={node}
            manifest={manifest}
            onUpdateExecutionPolicy={onUpdateExecutionPolicy}
          />
        </TabsContent>
      </Tabs>

      {/* Footer actions */}
      <div className="flex items-center justify-between border-t border-[var(--border)] px-4 py-2.5">
        <span className="ff-text-supporting truncate text-[var(--text-secondary)]">
          {manifest?.simulationPolicy ? `Simulation: ${manifest.simulationPolicy}` : category.label}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onDeleteNode(node.id)}
          className="text-[var(--error)] hover:bg-[var(--error-subtle)] hover:text-[var(--error)]"
        >
          <Trash2 aria-hidden="true" />
          <span>Delete node</span>
        </Button>
      </div>
    </aside>
  );
}
