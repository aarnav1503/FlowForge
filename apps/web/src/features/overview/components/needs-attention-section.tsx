import { ArrowRight, CheckCircle2, XCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { ErrorState } from "@/components/feedback";
import { Button, StatusBadge } from "@/components/ui";
import { formatRelativeTime, formatShortId, formatTimestamp } from "@/lib/format";
import type { AsyncSectionState, ExecutionSummary } from "../types";
import { OverviewRowsSkeleton } from "./overview-skeleton";

export interface NeedsAttentionSectionProps {
  failedExecutions: AsyncSectionState<ExecutionSummary[]>;
  workflowNameById: Map<string, string>;
  onRetry: () => void;
}

export function NeedsAttentionSection({
  failedExecutions,
  workflowNameById,
  onRetry,
}: NeedsAttentionSectionProps) {
  return (
    <section aria-labelledby="needs-attention-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id="needs-attention-heading" className="ff-text-section-title text-[var(--text)]">
            Needs Attention
          </h2>
          {failedExecutions.status === "success" && failedExecutions.data.length > 0 ? (
            <StatusBadge
              tone="error"
              icon={XCircle}
              label={`${failedExecutions.data.length} failed`}
            />
          ) : null}
        </div>
        {failedExecutions.status === "success" && failedExecutions.data.length > 0 ? (
          <Link
            to="/executions"
            className="inline-flex items-center gap-1 text-[12px] leading-[16px] font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-hover)]"
          >
            <span>Open Executions</span>
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : null}
      </div>

      {failedExecutions.status === "loading" ? (
        <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
          <OverviewRowsSkeleton rows={2} />
        </div>
      ) : failedExecutions.status === "error" ? (
        <ErrorState
          title="Unable to load failed executions"
          description={
            failedExecutions.unauthenticated
              ? "Authentication is required to inspect execution failures in this workspace."
              : failedExecutions.error.message
          }
          action={
            <Button variant="secondary" onClick={onRetry}>
              Retry
            </Button>
          }
        />
      ) : failedExecutions.data.length === 0 ? (
        <div className="flex flex-col gap-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <StatusBadge tone="success" icon={CheckCircle2} label="No failed executions" />
            <span className="ff-text-body text-[var(--text-secondary)]">
              No execution failures reported for this workspace.
            </span>
          </div>
          <span className="ff-text-supporting text-[var(--text-secondary)]">
            Trigger health warnings are not exposed by a workspace-wide API.
          </span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-[8px] border border-[var(--border)] border-l-[3px] border-l-[var(--error)] bg-[var(--surface)]">
          <ul className="divide-y divide-[var(--border)]">
            {failedExecutions.data.map((execution) => {
              const resolvedName = workflowNameById.get(execution.workflowId);
              const timestamp = execution.finishedAt ?? execution.startedAt ?? execution.queuedAt;
              const explanation =
                execution.errorMessage ||
                (execution.errorCode
                  ? `Execution failed (${execution.errorCode}).`
                  : "Execution failed without an error message.");

              return (
                <li
                  key={execution.id}
                  className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-[var(--surface-hover)] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone="error" icon={XCircle} label="Failed" />
                      {resolvedName ? (
                        <span className="truncate text-[13px] leading-[20px] font-medium text-[var(--text)]">
                          {resolvedName}
                        </span>
                      ) : (
                        <span
                          title={execution.workflowId}
                          className="font-mono text-[12px] leading-[18px] text-[var(--text)]"
                        >
                          {formatShortId(execution.workflowId)}
                        </span>
                      )}
                      {execution.errorCode ? (
                        <code className="rounded-[4px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                          {execution.errorCode}
                        </code>
                      ) : null}
                    </div>
                    <p className="ff-text-supporting truncate text-[var(--text-secondary)]">
                      {explanation}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3 sm:pl-4">
                    <time
                      dateTime={timestamp}
                      title={formatTimestamp(timestamp)}
                      className="ff-text-supporting whitespace-nowrap text-[var(--text-secondary)]"
                    >
                      {formatRelativeTime(timestamp)}
                    </time>
                    <Button asChild variant="secondary" size="sm">
                      <Link
                        to={`/workflows/${execution.workflowId}?mode=runs&executionId=${encodeURIComponent(execution.id)}`}
                      >
                        Inspect run
                      </Link>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-[var(--border)] bg-[var(--bg)] px-4 py-2">
            <p className="ff-text-supporting text-[var(--text-secondary)]">
              Showing failed executions. Trigger and workflow configuration checks are not yet
              exposed as a workspace-wide API.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
