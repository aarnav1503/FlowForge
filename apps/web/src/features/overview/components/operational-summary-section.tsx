import { cn } from "@/lib/utils";
import type { AsyncSectionState, ExecutionListResponse, WorkflowListResponse } from "../types";
import { SkeletonBlock } from "./overview-skeleton";

interface MetricItem {
  label: string;
  value: string | null;
  detail: string;
  tone?: "default" | "success" | "error";
  loading?: boolean;
}

export interface OperationalSummarySectionProps {
  workflows: AsyncSectionState<WorkflowListResponse>;
  executions: AsyncSectionState<ExecutionListResponse>;
}

function formatCount(count: number, hasMore: boolean): string {
  return hasMore ? `${count}+` : String(count);
}

export function OperationalSummarySection({
  workflows,
  executions,
}: OperationalSummarySectionProps) {
  const wfLoading = workflows.status === "loading";
  const exLoading = executions.status === "loading";

  const wfData = workflows.status === "success" ? workflows.data : null;
  const exData = executions.status === "success" ? executions.data : null;

  const activeWorkflows = wfData
    ? wfData.items.filter((item) => item.status === "ACTIVE").length
    : 0;
  const succeededExecutions = exData
    ? exData.items.filter((item) => item.status === "COMPLETED").length
    : 0;
  const failedExecutions = exData
    ? exData.items.filter((item) => item.status === "FAILED").length
    : 0;

  const metrics: MetricItem[] = [
    {
      label: "Workflows",
      loading: wfLoading,
      value: wfData ? formatCount(wfData.items.length, wfData.pageInfo.hasMore) : null,
      detail:
        workflows.status === "error"
          ? "Unavailable"
          : wfData?.pageInfo.hasMore
            ? "First 100 loaded"
            : "In workspace",
    },
    {
      label: "Active workflows",
      loading: wfLoading,
      value: wfData ? formatCount(activeWorkflows, wfData.pageInfo.hasMore) : null,
      detail:
        workflows.status === "error"
          ? "Unavailable"
          : wfData?.pageInfo.hasMore
            ? "Among first 100"
            : "Status: Active",
    },
    {
      label: "Executions",
      loading: exLoading,
      value: exData ? formatCount(exData.items.length, exData.pageInfo.hasMore) : null,
      detail:
        executions.status === "error"
          ? "Unavailable"
          : exData?.pageInfo.hasMore
            ? "First 100 loaded"
            : "Total recorded",
    },
    {
      label: "Succeeded",
      loading: exLoading,
      value: exData ? formatCount(succeededExecutions, exData.pageInfo.hasMore) : null,
      detail:
        executions.status === "error"
          ? "Unavailable"
          : exData?.pageInfo.hasMore
            ? "Among first 100"
            : "Completed runs",
      tone: exData && succeededExecutions > 0 ? "success" : "default",
    },
    {
      label: "Failed",
      loading: exLoading,
      value: exData ? formatCount(failedExecutions, exData.pageInfo.hasMore) : null,
      detail:
        executions.status === "error"
          ? "Unavailable"
          : exData?.pageInfo.hasMore
            ? "Among first 100"
            : "Failed runs",
      tone: exData && failedExecutions > 0 ? "error" : "default",
    },
  ];

  return (
    <section aria-labelledby="operational-summary-heading" className="flex flex-col gap-2">
      <h2 id="operational-summary-heading" className="ff-text-section-title text-[var(--text)]">
        Operational Summary
      </h2>

      <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
        <dl className="grid grid-cols-2 divide-x divide-y divide-[var(--border)] sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0">
          {metrics.map((metric) => (
            <div
              key={metric.label}
              className="flex min-w-0 flex-col gap-1 px-4 py-3.5 last:col-span-2 sm:last:col-span-1"
            >
              <dt className="ff-text-supporting truncate text-[var(--text-secondary)]">
                {metric.label}
              </dt>
              <dd
                className={cn(
                  "ff-text-figure",
                  metric.tone === "success"
                    ? "text-[var(--success)]"
                    : metric.tone === "error"
                      ? "text-[var(--error)]"
                      : "text-[var(--text)]",
                )}
              >
                {metric.loading ? (
                  <SkeletonBlock className="my-1 h-6 w-12" />
                ) : metric.value !== null ? (
                  metric.value
                ) : (
                  <span className="text-[var(--text-secondary)]">—</span>
                )}
              </dd>
              <span className="ff-text-supporting truncate text-[var(--text-secondary)]">
                {metric.detail}
              </span>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
