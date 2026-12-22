import { Activity, ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Button, StatusBadge } from "@/components/ui";
import { formatDuration, formatRelativeTime, formatShortId, formatTimestamp } from "@/lib/format";
import { formatTriggerType, getExecutionStatusPresentation } from "../status-mappers";
import type { AsyncSectionState, ExecutionListResponse } from "../types";
import { OverviewRowsSkeleton } from "./overview-skeleton";

const RECENT_EXECUTIONS_DISPLAY_LIMIT = 8;

export interface RecentExecutionsSectionProps {
  executions: AsyncSectionState<ExecutionListResponse>;
  workflowNameById: Map<string, string>;
  onRetry: () => void;
}

export function RecentExecutionsSection({
  executions,
  workflowNameById,
  onRetry,
}: RecentExecutionsSectionProps) {
  const items =
    executions.status === "success"
      ? executions.data.items.slice(0, RECENT_EXECUTIONS_DISPLAY_LIMIT)
      : [];

  return (
    <section aria-labelledby="recent-executions-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="recent-executions-heading" className="ff-text-section-title text-[var(--text)]">
          Recent Executions
        </h2>
        <Link
          to="/executions"
          className="inline-flex items-center gap-1 text-[12px] leading-[16px] font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-hover)]"
        >
          <span>View all</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      {executions.status === "loading" ? (
        <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
          <OverviewRowsSkeleton rows={4} />
        </div>
      ) : executions.status === "error" ? (
        <ErrorState
          title="Unable to load recent executions"
          description={
            executions.unauthenticated
              ? "Authentication is required to view executions for this workspace."
              : executions.error.message
          }
          action={
            <Button variant="secondary" onClick={onRetry}>
              Retry
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No executions yet"
          description="Workflow runs will appear here once a workflow is executed manually, by webhook, or on a schedule."
          action={
            <Button asChild variant="secondary">
              <Link to="/workflows">Go to Workflows</Link>
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg)]">
                  <th
                    scope="col"
                    className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
                  >
                    Workflow
                  </th>
                  <th
                    scope="col"
                    className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
                  >
                    Trigger
                  </th>
                  <th
                    scope="col"
                    className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
                  >
                    Started
                  </th>
                  <th
                    scope="col"
                    className="h-9 px-4 text-right text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
                  >
                    Duration
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((execution) => {
                  const status = getExecutionStatusPresentation(execution.status);
                  const resolvedName = workflowNameById.get(execution.workflowId);
                  const startedRef = execution.startedAt ?? execution.queuedAt;

                  return (
                    <tr
                      key={execution.id}
                      className="h-[var(--table-row-height)] transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <td className="max-w-[260px] px-4 py-2">
                        <Link
                          to={`/workflows/${execution.workflowId}?mode=runs&executionId=${encodeURIComponent(execution.id)}`}
                          className="block truncate hover:text-[var(--accent)] hover:underline"
                        >
                          {resolvedName ? (
                            <span className="block truncate text-[13px] leading-[20px] font-medium text-[var(--text)]">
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
                        </Link>
                      </td>
                      <td className="px-4 py-2">
                        <StatusBadge
                          tone={status.tone}
                          icon={status.icon}
                          label={status.label}
                        />
                      </td>
                      <td className="px-4 py-2 text-[13px] leading-[20px] text-[var(--text-secondary)]">
                        {formatTriggerType(execution.triggerType)}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        <time
                          dateTime={startedRef}
                          title={formatTimestamp(startedRef)}
                          className="text-[12px] leading-[16px] text-[var(--text-secondary)]"
                        >
                          {formatRelativeTime(startedRef)}
                        </time>
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-[12px] leading-[18px] whitespace-nowrap text-[var(--text)]">
                        {formatDuration(
                          execution.durationMs,
                          execution.startedAt,
                          execution.finishedAt,
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
