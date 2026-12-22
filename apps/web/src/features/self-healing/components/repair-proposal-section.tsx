import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { StatusBadge } from "@/components/ui";
import { ProposalDiffCanvas } from "@/features/ai-builder/components/proposal-diff-canvas";
import { computeGraphDiff } from "@/features/ai-builder/proposal-diff";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import { formatShortId } from "@/lib/format";
import type { SelfHealingRepairProposalDto, WorkflowVersionDetailDto } from "../types";

export interface RepairProposalSectionProps {
  proposal: SelfHealingRepairProposalDto;
  baselineVersion: WorkflowVersionDetailDto | null;
  baselineLoading: boolean;
  baselineError: string | null;
}

export function RepairProposalSection({
  proposal,
  baselineVersion,
  baselineLoading,
  baselineError,
}: RepairProposalSectionProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const diff = useMemo(() => {
    if (!baselineVersion) return null;
    return computeGraphDiff(baselineVersion.graphJson, proposal.proposedGraph);
  }, [baselineVersion, proposal.proposedGraph]);

  const isValid = proposal.validation.valid && proposal.validation.errors.length === 0;

  return (
    <section
      aria-label="Repair proposal review"
      className="flex flex-col gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="ff-text-section-title text-[var(--text)]">Suggested repair</h2>
            <StatusBadge tone="info" label="Repair proposal available" />
            {isValid ? (
              <StatusBadge tone="success" icon={CheckCircle2} label="Proposed graph valid" />
            ) : (
              <StatusBadge
                tone="error"
                icon={XCircle}
                label={`Invalid (${proposal.validation.errors.length})`}
              />
            )}
          </div>
          <p className="text-[13px] leading-[20px] text-[var(--text)]">{proposal.summary}</p>
          <p className="font-mono text-[12px] text-[var(--text-secondary)]">
            Proposal {formatShortId(proposal.proposalId)} · Baseline version{" "}
            {baselineVersion ? `v${baselineVersion.versionNumber}` : formatShortId(proposal.workflowVersionId)}{" "}
            · Execution {formatShortId(proposal.executionId)}
          </p>
        </div>
      </div>

      {/* Persistent mandatory capability notice */}
      <div
        role="note"
        className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3.5 py-2.5 text-[12px] leading-[18px] text-[var(--warning)]"
      >
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          <strong>
            This is a suggested repair only. FlowForge does not currently support applying or saving
            repair proposals from this screen.
          </strong>{" "}
          Review the changes below and update the workflow manually in the Design editor if you
          choose to adopt them.
        </span>
      </div>

      {/* Prominent validation failure banner */}
      {!isValid ? (
        <div
          role="alert"
          className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] p-3 text-[12px] text-[var(--error)]"
        >
          <span className="font-semibold">
            Proposed graph failed validation — do not copy or adopt it unchanged.
          </span>
          <ul className="space-y-1 text-[var(--text)]">
            {proposal.validation.errors.map((err, i) => (
              <li key={i}>
                <code className="mr-1.5 font-mono font-semibold text-[var(--error)]">
                  {err.code}
                </code>
                {err.nodeId ? (
                  <code className="mr-1.5 font-mono text-[var(--text-secondary)]">
                    [{err.nodeId}]
                  </code>
                ) : null}
                <span>{err.message}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Change counts */}
      <div className="flex flex-wrap gap-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 font-mono text-[12px]">
        <span className="text-[var(--success)]">+{proposal.addedNodeIds.length} added nodes</span>
        <span className="text-[var(--warning)]">
          ~{proposal.affectedNodeIds.length} affected nodes
        </span>
        <span className="text-[var(--error)]">−{proposal.removedNodeIds.length} removed nodes</span>
        <span className="text-[var(--text-secondary)]">
          ±{proposal.updatedEdgeIds.length} updated edges
        </span>
      </div>

      {/* Graph comparison against immutable execution version */}
      <div className="flex flex-col gap-2">
        <span className="text-[12px] font-semibold text-[var(--text)]">
          Proposed graph diff (vs immutable execution version)
        </span>
        {baselineLoading ? (
          <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-4 text-[12px] text-[var(--text-secondary)]">
            Loading immutable workflow version snapshot for comparison...
          </p>
        ) : baselineError ? (
          <p
            role="alert"
            className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] p-3 text-[12px] text-[var(--warning)]"
          >
            Baseline version unavailable ({baselineError}). Inspect the typed changes and full
            proposed JSON below.
          </p>
        ) : diff ? (
          <ProposalDiffCanvas
            diff={diff}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
          />
        ) : null}
      </div>

      {/* Typed change list */}
      {proposal.changes.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-[12px] font-semibold text-[var(--text)]">
            Structured changes ({proposal.changes.length})
          </span>
          <ul className="flex flex-col gap-2">
            {proposal.changes.map((chg, idx) => (
              <li
                key={`${chg.type}-${chg.targetNodeId ?? chg.targetEdgeId ?? idx}`}
                className="flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono font-semibold text-[var(--text)]">
                    {chg.type}
                  </code>
                  {chg.targetNodeId ? (
                    <code className="font-mono text-[var(--text-secondary)]">
                      node:{chg.targetNodeId}
                    </code>
                  ) : null}
                  {chg.targetEdgeId ? (
                    <code className="font-mono text-[var(--text-secondary)]">
                      edge:{chg.targetEdgeId}
                    </code>
                  ) : null}
                  {chg.field ? (
                    <code className="font-mono text-[var(--accent)]">.{chg.field}</code>
                  ) : null}
                </div>
                <p className="text-[var(--text)]">{chg.reason}</p>
                {chg.originalValue !== undefined ? (
                  <JsonViewer label="Original value" value={chg.originalValue} />
                ) : null}
                {chg.proposedValue !== undefined ? (
                  <JsonViewer label="Proposed value" value={chg.proposedValue} />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Risks, warnings, required inputs, assumptions (never hidden!) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {proposal.requiredInputs.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] p-3 text-[12px]">
            <span className="font-semibold text-[var(--warning)]">
              Required inputs ({proposal.requiredInputs.length})
            </span>
            <ul className="space-y-1 text-[var(--text)]">
              {proposal.requiredInputs.map((req, idx) => (
                <li key={idx}>
                  <code className="font-mono font-medium">{req.nodeId}.{req.field}</code> —{" "}
                  {req.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {proposal.risks.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] p-3 text-[12px]">
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--error)]">
              <AlertTriangle className="size-3.5" aria-hidden="true" />
              Risks ({proposal.risks.length})
            </span>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text)]">
              {proposal.risks.map((risk, idx) => (
                <li key={idx}>{risk}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {proposal.warnings.length > 0 || proposal.validation.warnings.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--warning-border)] bg-[var(--bg)] p-3 text-[12px]">
            <span className="font-semibold text-[var(--warning)]">Warnings</span>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {proposal.warnings.map((w, idx) => (
                <li key={`w-${idx}`}>{w}</li>
              ))}
              {proposal.validation.warnings.map((w, idx) => (
                <li key={`vw-${idx}`}>
                  <code className="mr-1 font-mono">{w.code}</code>
                  {w.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {proposal.assumptions.length > 0 ? (
          <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px]">
            <span className="font-semibold text-[var(--text)]">Assumptions</span>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {proposal.assumptions.map((a, idx) => (
                <li key={idx}>{a}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Complete proposed graph JSON */}
      <JsonViewer label="Complete proposed graph (read-only)" value={proposal.proposedGraph} />
    </section>
  );
}
