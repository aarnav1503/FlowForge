import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type StatusTone,
} from "@/components/ui";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import type { WorkflowDetail } from "@/features/workflows/types";
import type {
  FieldDiffItem,
  GraphDiffResult,
  ProposalLifecycleStatus,
} from "../proposal-diff";
import type { AiValidationIssueDto, AiWorkflowProposalDto } from "../types";

export interface ProposalReviewPanelProps {
  targetWorkflow: WorkflowDetail;
  baseRevision: number;
  proposal: AiWorkflowProposalDto;
  diff: GraphDiffResult;
  validationErrors: AiValidationIssueDto[];
  validationWarnings: AiValidationIssueDto[];
  lifecycle: ProposalLifecycleStatus;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  isApplying: boolean;
  applyError: string | null;
  onVerifyRevision: () => void;
  onApprove: () => void;
  onReject: () => void;
}

const LIFECYCLE_BADGE: Record<
  ProposalLifecycleStatus,
  { tone: StatusTone; label: string; icon: typeof CheckCircle2 }
> = {
  generating: { tone: "info", label: "Generating", icon: Loader2 },
  ready: { tone: "info", label: "Ready for review", icon: Pencil },
  invalid: { tone: "error", label: "Invalid", icon: XCircle },
  stale: { tone: "warning", label: "Stale", icon: AlertTriangle },
  approved: { tone: "success", label: "Approved", icon: CheckCircle2 },
  rejected: { tone: "neutral", label: "Rejected", icon: Ban },
  failed: { tone: "error", label: "Failed", icon: XCircle },
};

function FieldDiffBlock({ item }: { item: FieldDiffItem }) {
  const tone =
    item.kind === "ADDED"
      ? "border-[var(--success-border)] bg-[var(--success-subtle)]"
      : item.kind === "REMOVED"
        ? "border-[var(--error-border)] bg-[var(--error-subtle)]"
        : "border-[var(--warning-border)] bg-[var(--warning-subtle)]";

  return (
    <div className={`flex flex-col gap-2 rounded-[6px] border p-2.5 text-[12px] ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <code className="font-mono font-semibold text-[var(--text)]">{item.path}</code>
        <span className="font-mono text-[12px] uppercase text-[var(--text-secondary)]">
          {item.kind}
          {item.redacted ? " · redacted" : ""}
        </span>
      </div>
      {item.hasBefore ? (
        <JsonViewer label="Before" value={item.before} present={item.hasBefore} />
      ) : null}
      {item.hasAfter ? (
        <JsonViewer label="After" value={item.after} present={item.hasAfter} />
      ) : null}
    </div>
  );
}

export function ProposalReviewPanel({
  targetWorkflow,
  baseRevision,
  proposal,
  diff,
  validationErrors,
  validationWarnings,
  lifecycle,
  selectedNodeId,
  onSelectNode,
  isApplying,
  applyError,
  onVerifyRevision,
  onApprove,
  onReject,
}: ProposalReviewPanelProps) {
  const [activeTab, setActiveTab] = useState("changes");
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (selectedNodeId) {
      setActiveTab("detail");
    }
  }, [selectedNodeId]);

  const badge = LIFECYCLE_BADGE[lifecycle];
  const selectedDiff = selectedNodeId
    ? diff.nodes.find((n) => n.id === selectedNodeId)
    : undefined;
  const changedNodes = diff.nodes.filter((n) => n.kind !== "UNCHANGED");
  const changedEdges = diff.edges.filter((e) => e.kind !== "UNCHANGED");

  const canApprove =
    lifecycle === "ready" &&
    validationErrors.length === 0 &&
    diff.summary.totalChanges > 0 &&
    !isApplying;

  const canReject =
    (lifecycle === "ready" || lifecycle === "invalid" || lifecycle === "stale") && !isApplying;

  const connectionChangesCount =
    diff.summary.addedEdges + diff.summary.modifiedEdges + diff.summary.removedEdges;

  return (
    <aside
      aria-label="Proposal change review panel"
      className="flex h-[440px] flex-col overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)] lg:h-[540px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] p-3.5">
        <div className="flex min-w-0 flex-col">
          <h3 className="truncate text-[13px] leading-[18px] font-semibold text-[var(--text)]">
            {targetWorkflow.name}
          </h3>
          <span className="truncate font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
            Base r{baseRevision} · Current r{targetWorkflow.draftRevision}
          </span>
        </div>
        <StatusBadge tone={badge.tone} icon={badge.icon} label={badge.label} />
      </div>

      {/* Stale / Approved / Error notices */}
      {lifecycle === "stale" ? (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3.5 py-2 text-[12px] text-[var(--warning)]"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            This workflow changed since the proposal was loaded (base r{baseRevision}, now r
            {targetWorkflow.draftRevision}). Approval is blocked to prevent overwriting newer edits.
          </span>
        </div>
      ) : lifecycle === "approved" ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--success-border)] bg-[var(--success-subtle)] px-3.5 py-2 text-[12px] text-[var(--success)]"
        >
          <span className="font-medium">Applied to draft workflow.</span>
          <Link
            to={`/workflows/${targetWorkflow.id}`}
            className="inline-flex items-center gap-1 font-medium underline"
          >
            <span>Open in editor</span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : null}

      {!diff.hasStableIdentity ? (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3.5 py-2 text-[12px] text-[var(--warning)]"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Stable IDs are missing or duplicated; comparison may be incomplete. Review full JSON
            before approving.
          </span>
        </div>
      ) : null}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="changes">Changes ({diff.summary.totalChanges})</TabsTrigger>
          <TabsTrigger value="detail">Detail</TabsTrigger>
          <TabsTrigger value="json">JSON</TabsTrigger>
        </TabsList>

        {/* CHANGES TAB */}
        <TabsContent value="changes" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[12px]">
          <div className="grid grid-cols-2 gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5 font-mono">
            <span className="text-[var(--success)]">+{diff.summary.addedNodes} added nodes</span>
            <span className="text-[var(--warning)]">~{diff.summary.modifiedNodes} modified nodes</span>
            <span className="text-[var(--error)]">−{diff.summary.removedNodes} removed nodes</span>
            <span className="text-[var(--text-secondary)]">±{connectionChangesCount} connections</span>
          </div>

          {validationErrors.length > 0 ? (
            <div
              role="alert"
              className="flex flex-col gap-1 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] p-2.5 text-[var(--error)]"
            >
              <span className="font-semibold">
                {validationErrors.length} validation error{validationErrors.length === 1 ? "" : "s"} block approval
              </span>
              {validationErrors.slice(0, 5).map((err, i) => (
                <div key={i} className="text-[var(--text)]">
                  <code className="mr-1 font-mono font-semibold text-[var(--error)]">
                    {err.code}
                  </code>
                  <span>{err.message}</span>
                </div>
              ))}
            </div>
          ) : null}

          {changedNodes.length === 0 && changedEdges.length === 0 ? (
            <p className="py-4 text-center text-[var(--text-secondary)]">
              No differences detected between the target workflow draft and this proposal.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {changedNodes.map((item) => {
                const ref = item.afterNode ?? item.beforeNode ?? {};
                const label = typeof ref.label === "string" ? ref.label : item.id;
                const Icon =
                  item.kind === "ADDED" ? Plus : item.kind === "REMOVED" ? Minus : Pencil;
                const color =
                  item.kind === "ADDED"
                    ? "text-[var(--success)]"
                    : item.kind === "REMOVED"
                      ? "text-[var(--error)]"
                      : "text-[var(--warning)]";
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectNode(item.id)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <Icon className={`size-3.5 shrink-0 ${color}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate font-medium text-[var(--text)]">
                        {label}
                      </span>
                      <code className="font-mono text-[var(--text-secondary)]">{item.id}</code>
                    </button>
                  </li>
                );
              })}

              {changedEdges.map((edge) => {
                const color =
                  edge.kind === "ADDED"
                    ? "text-[var(--success)]"
                    : edge.kind === "REMOVED"
                      ? "text-[var(--error)]"
                      : "text-[var(--warning)]";
                return (
                  <li
                    key={`edge-${edge.id}`}
                    className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5"
                  >
                    <span className={`font-mono font-semibold ${color}`}>{edge.kind}</span>
                    <code className="truncate font-mono text-[var(--text)]">edge {edge.id}</code>
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>

        {/* DETAIL TAB */}
        <TabsContent value="detail" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[12px]">
          {!selectedDiff ? (
            <p className="py-6 text-center text-[var(--text-secondary)]">
              Select a node on the diff canvas or Changes list to inspect configuration changes.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                <code className="font-mono font-semibold text-[var(--text)]">{selectedDiff.id}</code>
                <StatusBadge
                  tone={
                    selectedDiff.kind === "ADDED"
                      ? "success"
                      : selectedDiff.kind === "REMOVED"
                        ? "error"
                        : selectedDiff.kind === "MODIFIED"
                          ? "warning"
                          : "neutral"
                  }
                  label={selectedDiff.kind}
                />
              </div>

              {selectedDiff.positionChanged ? (
                <p className="text-[var(--text-secondary)]">Node canvas position changed.</p>
              ) : null}

              {selectedDiff.configChanges.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <span className="font-semibold text-[var(--text)]">Configuration changes</span>
                  {selectedDiff.configChanges.map((item) => (
                    <FieldDiffBlock key={item.path} item={item} />
                  ))}
                </div>
              ) : null}

              {selectedDiff.metaChanges.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <span className="font-semibold text-[var(--text)]">Metadata changes</span>
                  {selectedDiff.metaChanges.map((item) => (
                    <FieldDiffBlock key={item.path} item={item} />
                  ))}
                </div>
              ) : null}

              {selectedDiff.kind === "ADDED" && selectedDiff.afterNode ? (
                <JsonViewer label="Proposed node config" value={selectedDiff.afterNode.config ?? {}} />
              ) : selectedDiff.kind === "REMOVED" && selectedDiff.beforeNode ? (
                <JsonViewer label="Removed node config" value={selectedDiff.beforeNode.config ?? {}} />
              ) : selectedDiff.kind === "UNCHANGED" && selectedDiff.afterNode ? (
                <JsonViewer label="Unchanged node config" value={selectedDiff.afterNode.config ?? {}} />
              ) : null}
            </>
          )}
        </TabsContent>

        {/* FULL JSON TAB */}
        <TabsContent value="json" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[12px]">
          <JsonViewer label="Complete proposed graph" value={proposal.graph} />
        </TabsContent>
      </Tabs>

      {/* Explicit approval / rejection footer */}
      <div className="flex flex-col gap-2 border-t border-[var(--border)] bg-[var(--bg)] p-3">
        {applyError ? (
          <p role="alert" className="text-[12px] text-[var(--error)]">
            {applyError}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={onVerifyRevision}
            disabled={isApplying}
            title="Check latest workflow revision"
          >
            <RefreshCw aria-hidden="true" />
            <span>Check r{targetWorkflow.draftRevision}</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!canReject}
            onClick={onReject}
          >
            Reject
          </Button>
          <Button
            size="sm"
            variant="primary"
            className="flex-1"
            disabled={!canApprove}
            onClick={() => setConfirmOpen(true)}
          >
            {isApplying ? (
              <>
                <Loader2 className="animate-spin" aria-hidden="true" />
                <span>Applying...</span>
              </>
            ) : (
              <span>Approve & apply</span>
            )}
          </Button>
        </div>
      </div>

      {/* Explicit approval confirmation dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace entire workflow draft?</DialogTitle>
            <DialogDescription>
              Approving will <strong>replace and overwrite the entire current draft graph</strong>{" "}
              of <strong>{targetWorkflow.name}</strong> with the complete proposed graph.
            </DialogDescription>
          </DialogHeader>
          <div
            role="note"
            className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2.5 text-[12px] leading-[18px] text-[var(--warning)]"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Full draft replacement — not a selective merge.</strong> Highlighted changes
              are for review only; the entire draft graph will be overwritten. This operation is
              protected by optimistic concurrency (<code>expectedRevision: r{baseRevision}</code>)
              and does <strong>not</strong> activate or execute the workflow.
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px]">
            <dt className="text-[var(--text-secondary)]">Added nodes</dt>
            <dd className="font-mono text-[var(--success)]">+{diff.summary.addedNodes}</dd>
            <dt className="text-[var(--text-secondary)]">Modified nodes</dt>
            <dd className="font-mono text-[var(--warning)]">~{diff.summary.modifiedNodes}</dd>
            <dt className="text-[var(--text-secondary)]">Removed nodes</dt>
            <dd className="font-mono text-[var(--error)]">−{diff.summary.removedNodes}</dd>
            <dt className="text-[var(--text-secondary)]">Connection changes</dt>
            <dd className="font-mono text-[var(--text)]">±{connectionChangesCount}</dd>
            <dt className="text-[var(--text-secondary)]">Warnings</dt>
            <dd className="font-mono text-[var(--warning)]">{validationWarnings.length}</dd>
          </dl>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!canApprove}
              onClick={() => {
                setConfirmOpen(false);
                onApprove();
              }}
            >
              Replace draft & save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
