import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import { getNodeManifest } from "@/features/editor/node-catalog";
import { formatTimestamp } from "@/lib/format";
import type { AiValidationIssueDto, AiWorkflowProposalDto } from "../types";

export interface ProposalInspectorProps {
  proposal: AiWorkflowProposalDto;
  validationErrors: AiValidationIssueDto[];
  validationWarnings: AiValidationIssueDto[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function ProposalInspector({
  proposal,
  validationErrors,
  validationWarnings,
  selectedNodeId,
  onSelectNode,
}: ProposalInspectorProps) {
  const [activeTab, setActiveTab] = useState("summary");

  useEffect(() => {
    if (selectedNodeId) {
      setActiveTab("node");
    }
  }, [selectedNodeId]);

  const isValid = validationErrors.length === 0;
  const selectedRawNode = selectedNodeId
    ? proposal.graph.nodes.find((n) => n.id === selectedNodeId)
    : undefined;
  const nodeExplanation = selectedNodeId
    ? proposal.nodeExplanations.find((e) => e.nodeId === selectedNodeId)?.reason
    : undefined;
  const nodeErrors = selectedNodeId
    ? validationErrors.filter((e) => e.nodeId === selectedNodeId)
    : [];
  const nodeWarnings = selectedNodeId
    ? validationWarnings.filter((w) => w.nodeId === selectedNodeId)
    : [];

  return (
    <aside
      aria-label="Generated proposal inspector"
      className="flex h-[420px] flex-col overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)] lg:h-[520px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] p-3.5">
        <div className="flex min-w-0 flex-col">
          <h3 className="truncate text-[13px] leading-[18px] font-semibold text-[var(--text)]">
            {proposal.suggestedName}
          </h3>
          <span className="truncate font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
            {proposal.provider.name} · {proposal.provider.model}
          </span>
        </div>
        {isValid ? (
          <StatusBadge tone="success" icon={CheckCircle2} label="Schema valid" />
        ) : (
          <StatusBadge
            tone="error"
            icon={XCircle}
            label={`${validationErrors.length} error${validationErrors.length === 1 ? "" : "s"}`}
          />
        )}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="node">Node</TabsTrigger>
          <TabsTrigger value="validation">
            Validation ({validationErrors.length + validationWarnings.length})
          </TabsTrigger>
        </TabsList>

        {/* SUMMARY TAB */}
        <TabsContent value="summary" className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4 text-[12px] leading-[18px]">
          <div className="flex flex-col gap-1">
            <span className="font-semibold text-[var(--text)]">Explanation</span>
            <p className="text-[var(--text)]">{proposal.explanation}</p>
          </div>

          {proposal.requiredInputs.length > 0 ? (
            <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] p-2.5">
              <span className="font-semibold text-[var(--warning)]">
                Required before execution ({proposal.requiredInputs.length})
              </span>
              <ul className="flex flex-col gap-1.5">
                {proposal.requiredInputs.map((req, idx) => (
                  <li key={`${req.nodeId}-${req.field}-${idx}`} className="text-[var(--text)]">
                    <button
                      type="button"
                      onClick={() => onSelectNode(req.nodeId)}
                      className="cursor-pointer font-mono font-medium text-[var(--accent)] hover:underline"
                    >
                      {req.nodeId}
                    </button>{" "}
                    <code className="font-mono text-[var(--text-secondary)]">.{req.field}</code> —{" "}
                    {req.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {proposal.assumptions.length > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text)]">Assumptions</span>
              <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
                {proposal.assumptions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {proposal.warnings.length > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--warning)]">Warnings</span>
              <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
                {proposal.warnings.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex items-start gap-1.5 border-t border-[var(--border)] pt-2.5 text-[var(--text-secondary)]">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Generated {formatTimestamp(proposal.generatedAt)}. Not persisted on the server — open
              in Design editor to save as a draft workflow.
            </span>
          </div>
        </TabsContent>

        {/* NODE TAB */}
        <TabsContent value="node" className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-4 text-[12px] leading-[18px]">
          {!selectedRawNode ? (
            <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">
              Select a node on the preview canvas to inspect its configuration and validation.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-1 border-b border-[var(--border)] pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--text)]">
                    {typeof selectedRawNode.label === "string"
                      ? selectedRawNode.label
                      : String(selectedRawNode.type ?? "Node")}
                  </span>
                  {!getNodeManifest(
                    String(selectedRawNode.type ?? ""),
                    typeof selectedRawNode.version === "number" ? selectedRawNode.version : 1,
                  ) ? (
                    <StatusBadge tone="error" icon={XCircle} label="Unsupported" />
                  ) : null}
                </div>
                <span className="font-mono text-[var(--text-secondary)]">
                  {String(selectedRawNode.type ?? "unknown")}@v
                  {typeof selectedRawNode.version === "number" ? selectedRawNode.version : 1} ·{" "}
                  {String(selectedRawNode.id)}
                </span>
              </div>

              {nodeExplanation ? (
                <div className="flex flex-col gap-1">
                  <span className="font-semibold text-[var(--text)]">Why this node exists</span>
                  <p className="text-[var(--text-secondary)]">{nodeExplanation}</p>
                </div>
              ) : null}

              {nodeErrors.length > 0 ? (
                <div role="alert" className="flex flex-col gap-1 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] p-2.5 text-[var(--error)]">
                  {nodeErrors.map((err, i) => (
                    <div key={i}>
                      <code className="mr-1 font-mono font-semibold">{err.code}</code>
                      <span>{err.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {nodeWarnings.length > 0 ? (
                <div className="flex flex-col gap-1 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] p-2.5 text-[var(--warning)]">
                  {nodeWarnings.map((warn, i) => (
                    <div key={i}>
                      <code className="mr-1 font-mono font-semibold">{warn.code}</code>
                      <span>{warn.message}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              <JsonViewer
                label="Configuration (read-only)"
                value={selectedRawNode.config ?? {}}
                present={selectedRawNode.config !== undefined}
              />
            </>
          )}
        </TabsContent>

        {/* VALIDATION TAB */}
        <TabsContent value="validation" className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-4 text-[12px] leading-[18px]">
          {validationErrors.length === 0 && validationWarnings.length === 0 ? (
            <div className="flex items-center gap-2 rounded-[6px] border border-[var(--success-border)] bg-[var(--success-subtle)] p-3 text-[var(--success)]">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>
                No schema or graph validation errors reported. Review required inputs before
                executing.
              </span>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {[...validationErrors, ...validationWarnings].map((issue, idx) => {
                const isErr = issue.severity === "error";
                return (
                  <li
                    key={`${issue.code}-${idx}`}
                    className={`flex flex-col gap-1 rounded-[6px] border p-2.5 ${
                      isErr
                        ? "border-[var(--error-border)] bg-[var(--error-subtle)] text-[var(--error)]"
                        : "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isErr ? (
                        <XCircle className="size-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <code className="font-mono font-semibold">{issue.code}</code>
                      {issue.nodeId ? (
                        <button
                          type="button"
                          onClick={() => onSelectNode(issue.nodeId!)}
                          className="cursor-pointer font-mono text-[var(--accent)] hover:underline"
                        >
                          {issue.nodeId}
                        </button>
                      ) : null}
                    </div>
                    <span className="text-[var(--text)]">{issue.message}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </aside>
  );
}
