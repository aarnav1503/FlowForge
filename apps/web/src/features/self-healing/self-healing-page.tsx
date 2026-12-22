import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Info,
  Loader2,
  Stethoscope,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback";
import { PageHeader, useAppShell } from "@/components/layout";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { getExecutionById } from "@/features/executions/executions-api";
import type { ExecutionDetailDto } from "@/features/executions/types";
import { isValidUuid } from "@/features/editor/graph-utils";
import { ApiError } from "@/lib/api-client";
import { formatShortId, formatTimestamp } from "@/lib/format";
import { RepairProposalSection } from "./components/repair-proposal-section";
import { SELF_HEALING_LIMITS } from "./types";
import { useSelfHealing } from "./use-self-healing";

export function SelfHealingPage() {
  const { executionId } = useParams<{ executionId: string }>();
  const [searchParams] = useSearchParams();
  const { mobileMenuTrigger } = useAppShell();

  const validId = isValidUuid(executionId);
  const initialFocus = searchParams.get("focusNodeId") ?? "";

  const [execution, setExecution] = useState<ExecutionDetailDto | null>(null);
  const [execLoading, setExecLoading] = useState(true);
  const [execError, setExecError] = useState<string | null>(null);

  const healing = useSelfHealing(validId ? executionId : "", initialFocus);

  useEffect(() => {
    document.title = "FlowForge — Execution Diagnosis";
  }, []);

  useEffect(() => {
    if (!validId) {
      setExecLoading(false);
      return;
    }
    const controller = new AbortController();
    setExecLoading(true);
    setExecError(null);
    getExecutionById(executionId, { signal: controller.signal })
      .then((detail) => {
        if (!controller.signal.aborted) {
          setExecution(detail);
          setExecLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setExecError(err instanceof ApiError ? err.message : "Unable to load execution details.");
        setExecLoading(false);
      });
    return () => controller.abort();
  }, [executionId, validId]);

  const isEligible =
    execution !== null && (execution.status === "FAILED" || execution.status === "CANCELLED");

  const nodeIds = execution
    ? [...new Set(execution.nodeExecutions.map((n) => n.nodeId))].sort()
    : [];

  const backToRunHref = execution
    ? `/workflows/${execution.workflowId}?mode=runs&executionId=${encodeURIComponent(execution.id)}`
    : "/executions";

  if (!validId) {
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
        <div className="w-full max-w-[480px]">
          <ErrorState
            title="Invalid execution ID"
            description="The execution identifier in the URL is not a valid UUID."
            action={
              <Button asChild variant="secondary">
                <Link to="/executions">
                  <ArrowLeft aria-hidden="true" />
                  <span>Back to Executions</span>
                </Link>
              </Button>
            }
          />
        </div>
      </main>
    );
  }

  return (
    <>
      <PageHeader
        title="Execution Diagnosis"
        description="Analyze a failed or cancelled execution and review suggested repairs."
        breadcrumbs={[
          { label: "Executions", to: "/executions" },
          ...(execution
            ? [{ label: formatShortId(execution.id), to: backToRunHref }]
            : []),
        ]}
        leading={mobileMenuTrigger}
        metadata={<StatusBadge tone="neutral" label="Stateless · Read-only" />}
        actions={
          <Button asChild variant="secondary">
            <Link to={backToRunHref}>
              <ArrowLeft aria-hidden="true" />
              <span>Back to execution</span>
            </Link>
          </Button>
        }
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-5">
          {execLoading ? (
            <LoadingState label="Loading execution" description="Fetching run status and node context..." />
          ) : execError ? (
            <ErrorState
              title="Unable to load execution"
              description={execError}
              action={
                <Button asChild variant="secondary">
                  <Link to="/executions">Back to Executions</Link>
                </Button>
              }
            />
          ) : execution ? (
            <>
              {/* Request controls */}
              <section
                aria-label="Diagnosis request"
                className="flex flex-col gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <code className="font-mono font-medium text-[var(--text)]">
                      {formatShortId(execution.id)}
                    </code>
                    <StatusBadge
                      tone={execution.status === "FAILED" ? "error" : execution.status === "CANCELLED" ? "neutral" : "info"}
                      label={execution.status}
                    />
                    <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                      Version {formatShortId(execution.workflowVersionId)}
                    </span>
                  </div>
                </div>

                {!isEligible ? (
                  <div
                    role="note"
                    className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] text-[var(--warning)]"
                  >
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      Diagnosis is only available for terminal <strong>FAILED</strong> or{" "}
                      <strong>CANCELLED</strong> executions. This execution is currently{" "}
                      <strong>{execution.status}</strong>.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="diag-focus-node"
                          className="text-[12px] font-medium text-[var(--text)]"
                        >
                          Focus node (optional)
                        </label>
                        <Select
                          value={healing.focusNodeId || "__ALL__"}
                          onValueChange={(v) => healing.setFocusNodeId(v === "__ALL__" ? "" : v)}
                        >
                          <SelectTrigger id="diag-focus-node" className="bg-[var(--surface)]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__ALL__">Automatic (primary failed node)</SelectItem>
                            {nodeIds.map((id) => (
                              <SelectItem key={id} value={id}>
                                {id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex flex-col justify-end gap-2">
                        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text)]">
                          <input
                            type="checkbox"
                            checked={healing.includeRepairProposal}
                            onChange={(e) => healing.setIncludeRepairProposal(e.target.checked)}
                            className="size-3.5 accent-[var(--accent)]"
                          />
                          <span>Include suggested repair proposal when appropriate</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="diag-context"
                          className="text-[12px] font-medium text-[var(--text)]"
                        >
                          Additional context (optional)
                        </label>
                        <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                          {healing.additionalContext.length} /{" "}
                          {SELF_HEALING_LIMITS.maxAdditionalContextLength}
                        </span>
                      </div>
                      <Textarea
                        id="diag-context"
                        rows={3}
                        maxLength={SELF_HEALING_LIMITS.maxAdditionalContextLength}
                        value={healing.additionalContext}
                        disabled={healing.isDiagnosing}
                        onChange={(e) => healing.setAdditionalContext(e.target.value)}
                        placeholder="Optional operational details (do not paste API keys, tokens, or passwords)."
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Stateless analysis only — never modifies workflows or retries executions.
                      </span>
                      <div className="flex items-center gap-2">
                        {healing.result ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={healing.dismissLocalView}
                            disabled={healing.isDiagnosing}
                          >
                            Dismiss view
                          </Button>
                        ) : null}
                        <Button
                          variant="primary"
                          disabled={healing.isDiagnosing}
                          onClick={() => void healing.runDiagnosis()}
                        >
                          {healing.isDiagnosing ? (
                            <>
                              <Loader2 className="animate-spin" aria-hidden="true" />
                              <span>Diagnosing...</span>
                            </>
                          ) : (
                            <>
                              <Stethoscope aria-hidden="true" />
                              <span>Diagnose failure</span>
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </section>

              {/* Truthful synchronous loading banner */}
              {healing.isDiagnosing ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-3 rounded-[8px] border border-[var(--information-border)] bg-[var(--information-subtle)] px-4 py-3 text-[13px] text-[var(--information)]"
                >
                  <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                  <div className="flex flex-col gap-0.5">
                    <span className="font-medium">Analyzing execution evidence...</span>
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      Waiting for the synchronous diagnosis response. No percentage progress is
                      reported.
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Error states */}
              {healing.error ? (
                <div
                  role="alert"
                  className={`flex flex-col gap-1.5 rounded-[8px] border p-4 text-[13px] ${
                    healing.error.phase === "provider_unavailable" ||
                    healing.error.phase === "rate_limited" ||
                    healing.error.phase === "not_eligible"
                      ? "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]"
                      : "border-[var(--error-border)] bg-[var(--error-subtle)] text-[var(--error)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {healing.error.phase === "invalid" || healing.error.phase === "error" ? (
                      <XCircle className="size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{healing.error.title}</span>
                    <code className="rounded-[4px] border border-current/25 px-1.5 py-0.5 font-mono text-[12px] font-normal">
                      {healing.error.code}
                    </code>
                  </div>
                  <p className="text-[var(--text)]">{healing.error.message}</p>
                  {healing.resultIsPrevious ? (
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      Showing your previous successful diagnosis result below.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* Diagnosis results */}
              {healing.result ? (
                <>
                  {healing.result.staleVersionWarning.isStale ? (
                    <div
                      role="note"
                      className="flex items-start gap-2 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-4 py-2.5 text-[12px] text-[var(--warning)]"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>
                        {healing.result.staleVersionWarning.message ??
                          `Execution used version v${healing.result.staleVersionWarning.executionVersionNumber}, while the latest version is v${healing.result.staleVersionWarning.latestVersionNumber}.`}
                      </span>
                    </div>
                  ) : null}

                  {/* Result state banner */}
                  {healing.result.resultState === "NO_WORKFLOW_REPAIR_RECOMMENDED" ? (
                    <div
                      role="note"
                      className="flex items-start gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[13px] text-[var(--text)]"
                    >
                      <Info className="mt-0.5 size-4 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                      <div>
                        <strong className="font-semibold">No workflow repair recommended.</strong>{" "}
                        <span className="text-[var(--text-secondary)]">
                          The diagnosis indicates this failure may not be fixed by modifying the
                          workflow graph. Review the root-cause analysis and evidence below.
                        </span>
                      </div>
                    </div>
                  ) : healing.result.resultState === "INSUFFICIENT_EVIDENCE" ? (
                    <div
                      role="note"
                      className="flex items-start gap-2 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-4 py-3 text-[13px] text-[var(--warning)]"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <div>
                        <strong className="font-semibold">Insufficient evidence.</strong>{" "}
                        <span className="text-[var(--text)]">
                          Available logs or node outputs were insufficient to produce a reliable
                          repair recommendation.
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {/* Failure summary & Root-cause analysis */}
                  <section
                    aria-label="Failure diagnosis summary"
                    className="flex flex-col gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="ff-text-section-title text-[var(--text)]">
                            Failure summary
                          </h2>
                          <StatusBadge
                            tone="error"
                            label={healing.result.diagnosis.failureCategory}
                          />
                          <StatusBadge
                            tone={
                              healing.result.diagnosis.confidence === "HIGH"
                                ? "success"
                                : healing.result.diagnosis.confidence === "MEDIUM"
                                  ? "warning"
                                  : "neutral"
                            }
                            label={`Confidence: ${healing.result.diagnosis.confidence}`}
                          />
                          {healing.resultIsPrevious ? (
                            <StatusBadge tone="warning" label="Previous result" />
                          ) : null}
                        </div>
                        <p className="text-[13px] font-medium text-[var(--text)]">
                          {healing.result.diagnosis.summary}
                        </p>
                      </div>
                      <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                        {healing.result.provider.name} · {healing.result.provider.model}
                      </span>
                    </div>

                    {healing.result.diagnosis.discrepancyNote ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] text-[var(--warning)]"
                      >
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>{healing.result.diagnosis.discrepancyNote}</span>
                      </div>
                    ) : null}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[12px] font-semibold text-[var(--text)]">
                          Probable root cause (AI hypothesis)
                        </span>
                        <p className="text-[13px] leading-[20px] text-[var(--text)]">
                          {healing.result.diagnosis.probableRootCause}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[12px] font-semibold text-[var(--text)]">
                          Deterministic classification (evidence-based)
                        </span>
                        <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                          <code className="mr-1 font-mono font-semibold text-[var(--text)]">
                            {healing.result.deterministicClassification.category}
                          </code>
                          ({healing.result.deterministicClassification.confidence}) —{" "}
                          {healing.result.deterministicClassification.rationale}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <span className="text-[12px] font-semibold text-[var(--text)]">
                        Detailed explanation
                      </span>
                      <p className="text-[13px] leading-[20px] text-[var(--text-secondary)]">
                        {healing.result.diagnosis.detailedExplanation}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {healing.result.diagnosis.alternativeCauses.length > 0 ? (
                        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px]">
                          <span className="font-semibold text-[var(--text)]">
                            Alternative causes
                          </span>
                          <ul className="mt-1 list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
                            {healing.result.diagnosis.alternativeCauses.map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {healing.result.diagnosis.missingInformation.length > 0 ? (
                        <div className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] p-3 text-[12px]">
                          <span className="font-semibold text-[var(--warning)]">
                            Missing information
                          </span>
                          <ul className="mt-1 list-disc space-y-1 pl-4 text-[var(--text)]">
                            {healing.result.diagnosis.missingInformation.map((m, i) => (
                              <li key={i}>{m}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  </section>

                  {/* Observed evidence */}
                  <section
                    aria-label="Execution evidence"
                    className="flex flex-col gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="ff-text-section-title text-[var(--text)]">
                        Observed evidence
                      </h2>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] text-[var(--text-secondary)]">
                        <span>{healing.result.evidenceSummary.logCount} logs</span>
                        <span>· {healing.result.evidenceSummary.upstreamNodeCount} upstream nodes</span>
                        {healing.result.evidenceSummary.missingLogs ? (
                          <StatusBadge tone="warning" label="Missing logs" />
                        ) : null}
                        {healing.result.evidenceSummary.truncatedOutputs ? (
                          <StatusBadge tone="warning" label="Truncated outputs" />
                        ) : null}
                      </div>
                    </div>

                    {healing.result.diagnosis.evidenceRefs.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        No structured evidence references were returned.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[var(--border)] rounded-[6px] border border-[var(--border)]">
                        {healing.result.diagnosis.evidenceRefs.map((ref, idx) => (
                          <li
                            key={`${ref.kind}-${ref.logId ?? ref.nodeExecutionId ?? idx}`}
                            className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-3 py-2 text-[12px]"
                          >
                            <code className="rounded-[4px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono font-medium text-[var(--text)]">
                              {ref.kind}
                            </code>
                            {ref.nodeId ? (
                              <code className="font-mono text-[var(--accent)]">{ref.nodeId}</code>
                            ) : null}
                            {ref.errorCategory ? (
                              <code className="font-mono text-[var(--error)]">
                                {ref.errorCategory}
                              </code>
                            ) : null}
                            {ref.timestamp ? (
                              <time className="font-mono text-[var(--text-secondary)]">
                                {formatTimestamp(ref.timestamp)}
                              </time>
                            ) : null}
                            {ref.detail ? (
                              <span className="min-w-0 flex-1 break-words text-[var(--text)]">
                                {ref.detail}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {/* Repair proposal review (only when REPAIR_PROPOSED and proposal exists) */}
                  {healing.result.resultState === "REPAIR_PROPOSED" &&
                  healing.result.repairProposal ? (
                    <RepairProposalSection
                      proposal={healing.result.repairProposal}
                      baselineVersion={healing.baselineVersion}
                      baselineLoading={healing.baselineLoading}
                      baselineError={healing.baselineError}
                    />
                  ) : null}
                </>
              ) : isEligible && !healing.isDiagnosing && !healing.error ? (
                <EmptyState
                  icon={Stethoscope}
                  title="Ready to diagnose"
                  description="Click Diagnose failure to inspect redacted execution evidence and generate an AI-assisted root-cause analysis."
                />
              ) : null}
            </>
          ) : null}
        </div>
      </main>
    </>
  );
}
