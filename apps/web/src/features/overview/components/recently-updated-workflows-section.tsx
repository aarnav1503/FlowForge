import { ArrowRight, Workflow } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState } from "@/components/feedback";
import { Button, StatusBadge } from "@/components/ui";
import { formatRelativeTime, formatTimestamp } from "@/lib/format";
import { getWorkflowStatusPresentation } from "../status-mappers";
import type { AsyncSectionState, WorkflowListResponse } from "../types";
import { OverviewRowsSkeleton } from "./overview-skeleton";

const RECENT_WORKFLOWS_DISPLAY_LIMIT = 5;

export interface RecentlyUpdatedWorkflowsSectionProps {
  workflows: AsyncSectionState<WorkflowListResponse>;
  onRetry: () => void;
}

export function RecentlyUpdatedWorkflowsSection({
  workflows,
  onRetry,
}: RecentlyUpdatedWorkflowsSectionProps) {
  const items =
    workflows.status === "success"
      ? workflows.data.items.slice(0, RECENT_WORKFLOWS_DISPLAY_LIMIT)
      : [];

  return (
    <section aria-labelledby="recent-workflows-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="recent-workflows-heading" className="ff-text-section-title text-[var(--text)]">
          Recently Updated Workflows
        </h2>
        <Link
          to="/workflows"
          className="inline-flex items-center gap-1 text-[12px] leading-[16px] font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-hover)]"
        >
          <span>View all</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      {workflows.status === "loading" ? (
        <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
          <OverviewRowsSkeleton rows={3} />
        </div>
      ) : workflows.status === "error" ? (
        <ErrorState
          title="Unable to load workflows"
          description={
            workflows.unauthenticated
              ? "Authentication is required to view workflows for this workspace."
              : workflows.error.message
          }
          action={
            <Button variant="secondary" onClick={onRetry}>
              Retry
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Workflow}
          title="No workflows yet"
          description="Workflows created in this workspace will appear here ordered by most recent update."
          action={
            <Button asChild variant="secondary">
              <Link to="/workflows">Open Workflows</Link>
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left">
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
                    Revision
                  </th>
                  <th
                    scope="col"
                    className="h-9 px-4 text-right text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
                  >
                    Updated
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((workflow) => {
                  const status = getWorkflowStatusPresentation(workflow.status);
                  const versionLabel =
                    workflow.latestVersionNumber > 0
                      ? `v${workflow.latestVersionNumber}`
                      : `Draft r${workflow.draftRevision}`;

                  return (
                    <tr
                      key={workflow.id}
                      className="h-[var(--table-row-height)] transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <td className="max-w-[320px] px-4 py-2">
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-[13px] leading-[20px] font-medium text-[var(--text)]">
                            {workflow.name}
                          </span>
                          {workflow.description ? (
                            <span className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                              {workflow.description}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <StatusBadge
                          tone={status.tone}
                          icon={status.icon}
                          label={status.label}
                        />
                      </td>
                      <td className="px-4 py-2 font-mono text-[12px] leading-[18px] whitespace-nowrap text-[var(--text-secondary)]">
                        {versionLabel}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <time
                          dateTime={workflow.updatedAt}
                          title={formatTimestamp(workflow.updatedAt)}
                          className="text-[12px] leading-[16px] text-[var(--text-secondary)]"
                        >
                          {formatRelativeTime(workflow.updatedAt)}
                        </time>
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
