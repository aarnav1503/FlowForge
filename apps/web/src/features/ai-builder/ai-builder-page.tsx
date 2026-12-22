import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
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
  StatusBadge,
} from "@/components/ui";
import { validateEditorGraph } from "@/features/editor/graph-utils";
import type { WorkflowDefinitionV1 } from "@flowforge/workflow-schema";
import { PromptComposer } from "./components/prompt-composer";
import { ProposalInspector } from "./components/proposal-inspector";
import { ProposalPreviewCanvas } from "./components/proposal-preview-canvas";
import type { AiValidationIssueDto } from "./types";
import { useAiBuilder } from "./use-ai-builder";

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
  const { mobileMenuTrigger } = useAppShell();
  const builder = useAiBuilder();

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [draftName, setDraftName] = useState("");

  useEffect(() => {
    document.title = "FlowForge — AI Workflow Builder";
  }, []);

  useEffect(() => {
    if (builder.proposal) {
      setSelectedNodeId(null);
      setDraftName(builder.proposal.suggestedName);
    }
  }, [builder.proposal]);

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
