import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  GitCompare,
  Info,
  Loader2,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader, useAppShell } from "@/components/layout";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
} from "@/components/ui";
import { validateEditorGraph } from "@/features/editor/graph-utils";
import type { WorkflowDetail, WorkflowSummary } from "@/features/workflows/types";
import { getWorkflowById, listWorkflows } from "@/features/workflows/workflows-api";
import { ApiError } from "@/lib/api-client";
import type { WorkflowDefinitionV1 } from "@flowforge/workflow-schema";
import { applyProposalToWorkflowDraft } from "./ai-builder-api";
import { PromptComposer } from "./components/prompt-composer";
import { ProposalDiffCanvas } from "./components/proposal-diff-canvas";
import { ProposalInspector } from "./components/proposal-inspector";
import { ProposalPreviewCanvas } from "./components/proposal-preview-canvas";
import { ProposalReviewPanel } from "./components/proposal-review-panel";
import { computeGraphDiff, type ProposalLifecycleStatus } from "./proposal-diff";
import type { AiValidationIssueDto } from "./types";
import { useAiBuilder } from "./use-ai-builder";

type ReviewViewMode = "preview" | "compare";

function mergeValidationIssues(
  backendIssues: AiValidationIssueDto[],
  clientIssues: AiValidationIssueDto[],
): AiValidationIssueDto[] {
  const seen = new Set<string>();
  const merged: AiValidationIssueDto[] = [];
  for (const item of [...backendIssues, ...clientIssues]) {
    const key = `${item.severity}:${item.code}:${item.nodeId ?? ""}:${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

export function AiBuilderPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { mobileMenuTrigger } = useAppShell();
  const builder = useAiBuilder();

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [viewMode, setViewMode] = useState<ReviewViewMode>("preview");

  // Phase 20 — Target saved workflow comparison & explicit approval/rejection state
  const [availableWorkflows, setAvailableWorkflows] = useState<WorkflowSummary[]>([]);
  const [targetWorkflowId, setTargetWorkflowId] = useState<string>(
    () => searchParams.get("compareWorkflowId") ?? "",
  );
  const [targetWorkflow, setTargetWorkflow] = useState<WorkflowDetail | null>(null);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [targetLoading, setTargetLoading] = useState(false);
  const [targetError, setTargetError] = useState<string | null>(null);

  const [approvalState, setApprovalState] = useState<"none" | "approved" | "rejected" | "stale">(
    "none",
  );
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const applyingRef = useRef(false);
  const lastProposalIdRef = useRef<string | null>(null);

  useEffect(() => {
    document.title = "FlowForge — AI Workflow Builder";
  }, []);

  // Load workspace workflows for optional comparison target (best-effort; never blocks generation).
  useEffect(() => {
    const controller = new AbortController();
    listWorkflows({ limit: 50, signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setAvailableWorkflows(res.items);
        }
      })
      .catch(() => {
        // Ignore unauthenticated/offline workflow list errors cleanly.
      });
    return () => controller.abort();
  }, []);

  const loadTargetWorkflow = useCallback(async (id: string, preserveBaseRevision = false) => {
    if (!id) {
      setTargetWorkflow(null);
      setBaseRevision(null);
      setTargetError(null);
      return;
    }
    setTargetLoading(true);
    setTargetError(null);
    try {
      const detail = await getWorkflowById(id);
      setTargetWorkflow(detail);
      setAvailableWorkflows((prev) =>
        prev.map((wf) =>
          wf.id === detail.id
            ? { ...wf, name: detail.name, draftRevision: detail.draftRevision, updatedAt: detail.updatedAt }
            : wf,
        ),
      );
      setBaseRevision((prev) => {
        if (preserveBaseRevision && prev !== null) {
          if (detail.draftRevision !== prev) {
            setApprovalState("stale");
          }
          return prev;
        }
        setApprovalState("none");
        return detail.draftRevision;
      });
    } catch (err) {
      setTargetError(err instanceof ApiError ? err.message : "Unable to load target workflow.");
    } finally {
      setTargetLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!targetWorkflowId) return;
    void loadTargetWorkflow(targetWorkflowId, false);
  }, [loadTargetWorkflow, targetWorkflowId]);

  useEffect(() => {
    const nextId = builder.proposal?.proposalId ?? null;
    if (builder.proposal && nextId !== lastProposalIdRef.current) {
      lastProposalIdRef.current = nextId;
      setSelectedNodeId(null);
      setDraftName(builder.proposal.suggestedName);
      setApplyError(null);
      setApprovalState("none");
      if (targetWorkflow) {
        setBaseRevision(targetWorkflow.draftRevision);
      }
    }
  }, [builder.proposal, targetWorkflow]);

  // Combine backend validation with canonical client-side workflow-schema validation.
  const { mergedErrors, mergedWarnings } = useMemo(() => {
    if (!builder.proposal) {
      return { mergedErrors: [], mergedWarnings: [] };
    }
    const clientSummary = validateEditorGraph(
      builder.proposal.graph as unknown as WorkflowDefinitionV1,
    );
    const clientErrors: AiValidationIssueDto[] = clientSummary.errors.map((e) => ({
      code: e.code,
      severity: "error",
      message: e.message,
      nodeId: e.nodeId,
      edgeId: e.edgeId,
      path: e.fieldPath,
    }));
    const clientWarnings: AiValidationIssueDto[] = clientSummary.warnings.map((w) => ({
      code: w.code,
      severity: "warning",
      message: w.message,
      nodeId: w.nodeId,
      edgeId: w.edgeId,
      path: w.fieldPath,
    }));
    return {
      mergedErrors: mergeValidationIssues(builder.proposal.validation.errors, clientErrors),
      mergedWarnings: mergeValidationIssues(builder.proposal.validation.warnings, clientWarnings),
    };
  }, [builder.proposal]);

  const diffResult = useMemo(() => {
    if (!builder.proposal || !targetWorkflow) return null;
    return computeGraphDiff(targetWorkflow.draftGraph, builder.proposal.graph);
  }, [builder.proposal, targetWorkflow]);

  const lifecycle: ProposalLifecycleStatus = useMemo(() => {
    if (builder.isGenerating) return "generating";
    if (!builder.proposal) return builder.failure ? "failed" : "idle" as ProposalLifecycleStatus;
    if (approvalState === "approved") return "approved";
    if (approvalState === "rejected") return "rejected";
    if (
      approvalState === "stale" ||
      builder.proposalIsStale ||
      (targetWorkflow && baseRevision !== null && targetWorkflow.draftRevision !== baseRevision)
    ) {
      return "stale";
    }
    if (mergedErrors.length > 0) return "invalid";
    return "ready";
  }, [
    approvalState,
    baseRevision,
    builder.failure,
    builder.isGenerating,
    builder.proposal,
    builder.proposalIsStale,
    mergedErrors.length,
    targetWorkflow,
  ]);

  const activeStage = builder.isGenerating
    ? "generate"
    : builder.proposal
      ? "review"
      : "describe";

  const handleConfirmTransfer = async () => {
    const created = await builder.transferToEditor(draftName);
    if (created) {
      setTransferDialogOpen(false);
      navigate(`/workflows/${created.id}`);
    }
  };

  const handleApproveApply = async () => {
    if (
      applyingRef.current ||
      !builder.proposal ||
      !targetWorkflow ||
      baseRevision === null ||
      lifecycle !== "ready"
    ) {
      return;
    }

    applyingRef.current = true;
    setIsApplying(true);
    setApplyError(null);

    try {
      const updated = await applyProposalToWorkflowDraft(
        targetWorkflow.id,
        builder.proposal.graph,
        baseRevision,
      );
      setTargetWorkflow(updated);
      setBaseRevision(updated.draftRevision);
      setAvailableWorkflows((prev) =>
        prev.map((wf) =>
          wf.id === updated.id
            ? { ...wf, name: updated.name, draftRevision: updated.draftRevision, updatedAt: updated.updatedAt }
            : wf,
        ),
      );
      setApprovalState("approved");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setApprovalState("stale");
        setApplyError(
          "Revision conflict (409): this workflow was modified elsewhere. Review the latest draft before generating a new proposal.",
        );
        void loadTargetWorkflow(targetWorkflow.id, true);
      } else {
        setApplyError(
          err instanceof ApiError
            ? err.message
            : "Failed to apply proposal to the workflow draft.",
        );
      }
    } finally {
      applyingRef.current = false;
      setIsApplying(false);
    }
  };

  const handleReject = () => {
    setApprovalState("rejected");
    setApplyError(null);
  };

  return (
    <>
      <PageHeader
        title="AI Workflow Builder"
        description="Describe an automation in plain language and turn it into a workflow you can inspect, validate and edit."
        leading={mobileMenuTrigger}
        metadata={
          <StatusBadge
            tone="neutral"
            label="Draft proposal · not persisted"
          />
        }
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-5">
          {/* Compact Describe → Generate → Review indicator */}
          <ol
            aria-label="Workflow generation steps"
            className="flex flex-wrap items-center gap-2 text-[12px] leading-[16px]"
          >
            {[
              { id: "describe", label: "1. Describe" },
              { id: "generate", label: "2. Generate" },
              { id: "review", label: "3. Review & open in editor" },
            ].map((step, index) => {
              const current = activeStage === step.id;
              const done =
                (step.id === "describe" && activeStage !== "describe") ||
                (step.id === "generate" && activeStage === "review");
              return (
                <li key={step.id} className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-medium ${
                      current
                        ? "border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]"
                        : done
                          ? "border-[var(--success-border)] bg-[var(--success-subtle)] text-[var(--success)]"
                          : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {done ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : null}
                    <span>{step.label}</span>
                  </span>
                  {index < 2 ? (
                    <ArrowRight className="size-3.5 text-[var(--icon-muted)]" aria-hidden="true" />
                  ) : null}
                </li>
              );
            })}
          </ol>

          {/* Honest Case B capability disclosure */}
          <div
            role="note"
            className="flex items-start gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)]"
          >
            <Info className="mt-0.5 size-4 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
            <span>
              <strong className="text-[var(--text)]">Backend capability note:</strong> Only
              stateless <code className="font-mono">POST /api/v1/ai/workflows/generate</code> is
              available — conversational refinement and graph-patch endpoints do not exist yet.
              You can compare any generated proposal against a saved workflow draft below and
              explicitly approve or reject applying it.
            </span>
          </div>

          {/* Primary prompt composer */}
          <PromptComposer builder={builder} />

          {/* Truthful synchronous generating state (no fake progress bar) */}
          {builder.isGenerating ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 rounded-[8px] border border-[var(--information-border)] bg-[var(--information-subtle)] px-4 py-3 text-[13px] text-[var(--information)]"
            >
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">Generating workflow proposal...</span>
                <span className="text-[12px] text-[var(--text-secondary)]">
                  Waiting for the configured AI provider and canonical schema validation. No
                  percentage progress is reported by the synchronous API.
                </span>
              </div>
            </div>
          ) : null}

          {/* Semantic failure banner */}
          {builder.failure ? (
            <div
              role="alert"
              className={`flex flex-col gap-2 rounded-[8px] border p-4 text-[13px] ${
                builder.failure.phase === "provider_unavailable"
                  ? "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]"
                  : "border-[var(--error-border)] bg-[var(--error-subtle)] text-[var(--error)]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  {builder.failure.phase === "provider_unavailable" ? (
                    <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="size-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{builder.failure.title}</span>
                  <code className="rounded-[4px] border border-current/25 px-1.5 py-0.5 font-mono text-[12px] font-normal">
                    {builder.failure.code}
                  </code>
                </div>
                <Button size="sm" variant="secondary" onClick={builder.clearError}>
                  Dismiss
                </Button>
              </div>
              <p className="text-[13px] text-[var(--text)]">{builder.failure.message}</p>

              {builder.failure.validation?.errors && builder.failure.validation.errors.length > 0 ? (
                <ul className="mt-1 space-y-1 rounded-[6px] border border-[var(--error-border)] bg-[var(--surface)] p-3 text-[12px] text-[var(--text)]">
                  {builder.failure.validation.errors.map((err, idx) => (
                    <li key={idx}>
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
              ) : null}

              {builder.failure.schemaIssues && builder.failure.schemaIssues.length > 0 ? (
                <ul className="mt-1 space-y-1 rounded-[6px] border border-[var(--error-border)] bg-[var(--surface)] p-3 text-[12px] text-[var(--text)]">
                  {builder.failure.schemaIssues.map((issue, idx) => (
                    <li key={idx}>
                      <code className="mr-1.5 font-mono text-[var(--error)]">{issue.path || "root"}</code>
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {builder.proposal && builder.proposalIsStale ? (
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Showing your previous successful proposal below (from &ldquo;
                  {builder.proposal.description.slice(0, 72)}
                  {builder.proposal.description.length > 72 ? "..." : ""}&rdquo;).
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Transfer error */}
          {builder.transferError ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-[8px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-4 py-3 text-[12px] text-[var(--error)]"
            >
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span>{builder.transferError}</span>
            </div>
          ) : null}

          {/* Generated proposal review workspace */}
          {builder.proposal ? (
            <section aria-label="Generated workflow review" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="ff-text-section-title text-[var(--text)]">Generated preview</h2>
                  {builder.proposalIsStale ? (
                    <StatusBadge tone="warning" label="Previous result" />
                  ) : (
                    <StatusBadge tone="info" icon={Sparkles} label="Unsaved proposal" />
                  )}

                  {/* Preview | Compare & Review switch */}
                  <div
                    role="group"
                    aria-label="Proposal view mode"
                    className="ml-1 flex items-center rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={viewMode === "preview"}
                      onClick={() => setViewMode("preview")}
                      className={`h-7 cursor-pointer rounded-[6px] px-2.5 text-[12px] transition-colors ${
                        viewMode === "preview"
                          ? "bg-[var(--accent-subtle)] font-medium text-[var(--accent)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                      }`}
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      aria-pressed={viewMode === "compare"}
                      onClick={() => setViewMode("compare")}
                      className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-2.5 text-[12px] transition-colors ${
                        viewMode === "compare"
                          ? "bg-[var(--accent-subtle)] font-medium text-[var(--accent)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                      }`}
                    >
                      <GitCompare className="size-3.5" aria-hidden="true" />
                      <span>Compare & review</span>
                    </button>
                  </div>
                </div>

                <Button
                  variant="primary"
                  disabled={builder.isTransferring}
                  onClick={() => setTransferDialogOpen(true)}
                >
                  {builder.isTransferring ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden="true" />
                      <span>Creating draft...</span>
                    </>
                  ) : (
                    <>
                      <span>Open in Design editor</span>
                      <ArrowRight aria-hidden="true" />
                    </>
                  )}
                </Button>
              </div>

              {viewMode === "compare" ? (
                <div className="flex flex-col gap-3">
                  {/* Target workflow picker */}
                  <div className="flex flex-wrap items-center gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[12px]">
                    <span className="font-medium text-[var(--text)]">Compare against saved workflow:</span>
                    <Select
                      value={targetWorkflowId}
                      onValueChange={(val) => setTargetWorkflowId(val)}
                    >
                      <SelectTrigger
                        aria-label="Select target workflow for comparison"
                        className="h-8 w-[260px] bg-[var(--surface)]"
                      >
                        <SelectValue placeholder="Choose a workflow..." />
                      </SelectTrigger>
                      <SelectContent>
                        {availableWorkflows.map((wf) => (
                          <SelectItem key={wf.id} value={wf.id}>
                            {wf.name} (r{wf.draftRevision})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {targetLoading ? (
                      <span className="text-[var(--text-secondary)]">Loading workflow...</span>
                    ) : targetError ? (
                      <span className="text-[var(--error)]">{targetError}</span>
                    ) : null}
                  </div>

                  {targetWorkflow && diffResult && baseRevision !== null ? (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                      <ProposalDiffCanvas
                        diff={diffResult}
                        selectedNodeId={selectedNodeId}
                        onSelectNode={setSelectedNodeId}
                      />
                      <ProposalReviewPanel
                        targetWorkflow={targetWorkflow}
                        baseRevision={baseRevision}
                        proposal={builder.proposal}
                        diff={diffResult}
                        validationErrors={mergedErrors}
                        validationWarnings={mergedWarnings}
                        lifecycle={lifecycle}
                        selectedNodeId={selectedNodeId}
                        onSelectNode={setSelectedNodeId}
                        isApplying={isApplying}
                        applyError={applyError}
                        onVerifyRevision={() => void loadTargetWorkflow(targetWorkflow.id, true)}
                        onApprove={() => void handleApproveApply()}
                        onReject={handleReject}
                      />
                    </div>
                  ) : (
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-[13px] text-[var(--text-secondary)]">
                      Select an existing saved workflow above to compute a deterministic node,
                      connection, and configuration diff before approving changes.
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                  <ProposalPreviewCanvas
                    proposal={builder.proposal}
                    validationErrors={mergedErrors}
                    validationWarnings={mergedWarnings}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={setSelectedNodeId}
                  />
                  <ProposalInspector
                    proposal={builder.proposal}
                    validationErrors={mergedErrors}
                    validationWarnings={mergedWarnings}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={setSelectedNodeId}
                  />
                </div>
              )}
            </section>
          ) : (
            <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
              Generation history is not persisted by the backend API. Keep the current proposal open
              until you save it as a draft workflow in the Design editor.
            </p>
          )}
        </div>
      </main>

      {/* Transfer confirmation dialog */}
      <Dialog open={transferDialogOpen} onOpenChange={setTransferDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open proposal in Design editor?</DialogTitle>
            <DialogDescription>
              This creates a new <strong>DRAFT</strong> workflow in your workspace and opens it in
              the Design editor. The workflow will not be activated or executed automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5 py-1">
            <label
              htmlFor="ai-draft-name"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Workflow name
            </label>
            <Input
              id="ai-draft-name"
              value={draftName}
              maxLength={160}
              onChange={(e) => setDraftName(e.target.value)}
            />
          </div>
          {builder.transferError ? (
            <p role="alert" className="text-[12px] text-[var(--error)]">
              {builder.transferError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTransferDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!draftName.trim() || builder.isTransferring}
              onClick={() => void handleConfirmTransfer()}
            >
              {builder.isTransferring ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden="true" />
                  <span>Creating...</span>
                </>
              ) : (
                <>
                  <span>Create draft & open</span>
                  <ArrowRight aria-hidden="true" />
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
