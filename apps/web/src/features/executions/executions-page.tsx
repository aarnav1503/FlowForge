import {
  Activity,
  Ban,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
  type StatusTone,
} from "@/components/ui";
import { listWorkflows } from "@/features/workflows/workflows-api";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import { formatDuration, formatRelativeTime, formatShortId, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listExecutions } from "./executions-api";
import {
  EXECUTION_STATUSES,
  type ExecutionStatus,
  type ExecutionSummaryDto,
  type ExecutionTriggerType,
} from "./types";

const STATUS_META: Record<
  ExecutionStatus,
  { tone: StatusTone; label: string; icon: typeof CheckCircle2 }
> = {
  QUEUED: { tone: "neutral", label: "Queued", icon: Clock },
  RUNNING: { tone: "info", label: "Running", icon: Loader2 },
  WAITING: { tone: "warning", label: "Waiting", icon: Clock },
  COMPLETED: { tone: "success", label: "Succeeded", icon: CheckCircle2 },
  FAILED: { tone: "error", label: "Failed", icon: XCircle },
  CANCELLED: { tone: "neutral", label: "Cancelled", icon: Ban },
};

const TRIGGER_OPTIONS: Array<{ value: ExecutionTriggerType | "ALL"; label: string }> = [
  { value: "ALL", label: "All triggers" },
  { value: "MANUAL", label: "Manual" },
  { value: "WEBHOOK", label: "Webhook" },
  { value: "SCHEDULE", label: "Schedule" },
  { value: "RETRY", label: "Retry" },
];

export function ExecutionsPage() {
  const { mobileMenuTrigger } = useAppShell();

  const [items, setItems] = useState<ExecutionSummaryDto[]>([]);
  const [workflowNames, setWorkflowNames] = useState<Map<string, string>>(() => new Map());
  const [statusFilter, setStatusFilter] = useState<ExecutionStatus | "ALL">("ALL");
  const [triggerFilter, setTriggerFilter] = useState<ExecutionTriggerType | "ALL">("ALL");

  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [paginationError, setPaginationError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);

  useEffect(() => {
    document.title = "FlowForge — Executions";
  }, []);

  const loadWorkflowNames = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await listWorkflows({ limit: 100, signal });
      if (signal?.aborted) return;
      const map = new Map<string, string>();
      for (const wf of res.items) {
        map.set(wf.id, wf.name);
      }
      setWorkflowNames(map);
    } catch {
      // Name resolution is best-effort; fallback displays short UUID.
    }
  }, []);

  const loadPage = useCallback(
    async (cursor?: string, append = false, signal?: AbortSignal) => {
      const seq = ++reqSeqRef.current;
      if (append) {
        setIsLoadingMore(true);
        setPaginationError(null);
      } else {
        setIsLoading(true);
        setError(null);
        setPaginationError(null);
      }

      try {
        const res = await listExecutions(
          {
            limit: 25,
            ...(statusFilter !== "ALL" ? { status: statusFilter } : {}),
            ...(triggerFilter !== "ALL" ? { triggerType: triggerFilter } : {}),
            ...(cursor ? { cursor } : {}),
          },
          { signal },
        );
        if (signal?.aborted || seq !== reqSeqRef.current) return;

        setItems((prev) => {
          if (!append) return res.items;
          const byId = new Map(prev.map((row) => [row.id, row]));
          for (const row of res.items) byId.set(row.id, row);
          return [...byId.values()];
        });
        setHasMore(res.pageInfo.hasMore);
        setNextCursor(res.pageInfo.nextCursor);
      } catch (err) {
        if (signal?.aborted || seq !== reqSeqRef.current) return;
        const normalized = err instanceof Error ? err : new Error("Failed to load executions.");
        if (append) {
          setPaginationError(normalized.message);
        } else {
          setError(normalized);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [statusFilter, triggerFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadWorkflowNames(controller.signal);
    return () => controller.abort();
  }, [loadWorkflowNames]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPage(undefined, false, controller.signal);
    return () => controller.abort();
  }, [loadPage]);

  const activeFilters = statusFilter !== "ALL" || triggerFilter !== "ALL";

  const clearFilters = () => {
    setStatusFilter("ALL");
    setTriggerFilter("ALL");
  };

  const countLabel = useMemo(
    () => `${items.length}${hasMore ? "+" : ""} loaded`,
    [hasMore, items.length],
  );

  return (
    <>
      <PageHeader
        title="Executions"
        description="Monitor live and historical production workflow runs."
        leading={mobileMenuTrigger}
        metadata={<StatusBadge tone="neutral" label={countLabel} />}
        actions={
          <Button
            variant="secondary"
            disabled={isLoading}
            onClick={() => void loadPage(undefined, false)}
          >
            <RefreshCw className={cn(isLoading && "animate-spin")} aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as ExecutionStatus | "ALL")}
            >
              <SelectTrigger aria-label="Filter by execution status" className="w-[160px] bg-[var(--surface)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {EXECUTION_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {STATUS_META[status].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={triggerFilter}
              onValueChange={(v) => setTriggerFilter(v as ExecutionTriggerType | "ALL")}
            >
              <SelectTrigger aria-label="Filter by trigger type" className="w-[152px] bg-[var(--surface)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TRIGGER_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {activeFilters ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>

          {isLoading ? (
            <LoadingState label="Loading executions" description="Fetching workspace runs..." />
          ) : error ? (
            isUnauthenticatedError(error) ? (
              <EmptyState
                icon={Lock}
                title="Authentication required"
                description="Sign in is required to view workspace executions. No example runs are shown."
                meta={<StatusBadge tone="warning" label="Not signed in" />}
                action={
                  <Button variant="primary" onClick={() => void loadPage(undefined, false)}>
                    Retry
                  </Button>
                }
              />
            ) : isForbiddenError(error) ? (
              <ErrorState
                title="Access denied"
                description={error.message || "You do not have permission to view executions."}
                action={
                  <Button asChild variant="secondary">
                    <Link to="/">
                      <ShieldAlert aria-hidden="true" />
                      <span>Back to Overview</span>
                    </Link>
                  </Button>
                }
              />
            ) : (
              <ErrorState
                title="Unable to load executions"
                description={error instanceof ApiError ? error.message : error.message}
                action={
                  <Button variant="primary" onClick={() => void loadPage(undefined, false)}>
                    Retry
                  </Button>
                }
              />
            )
          ) : items.length === 0 ? (
            <EmptyState
              icon={Activity}
              title={activeFilters ? "No matching executions" : "No executions yet"}
              description={
                activeFilters
                  ? "No runs match the active status or trigger filter."
                  : "Live workflow executions will appear here once triggered manually, via webhook, or on a schedule."
              }
              action={
                activeFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : (
                  <Button asChild variant="secondary">
                    <Link to="/workflows">Go to Workflows</Link>
                  </Button>
                )
              }
            />
          ) : (
            <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--bg)]">
                      <th scope="col" className="h-9 px-4 text-[12px] font-medium text-[var(--text-secondary)]">
                        Execution
                      </th>
                      <th scope="col" className="h-9 px-4 text-[12px] font-medium text-[var(--text-secondary)]">
                        Workflow
                      </th>
                      <th scope="col" className="h-9 px-4 text-[12px] font-medium text-[var(--text-secondary)]">
                        Status
                      </th>
                      <th scope="col" className="h-9 px-4 text-[12px] font-medium text-[var(--text-secondary)]">
                        Trigger
                      </th>
                      <th scope="col" className="h-9 px-4 text-[12px] font-medium text-[var(--text-secondary)]">
                        Started
                      </th>
                      <th scope="col" className="h-9 px-4 text-right text-[12px] font-medium text-[var(--text-secondary)]">
                        Duration
                      </th>
                      <th scope="col" className="h-9 px-4 text-right text-[12px] font-medium text-[var(--text-secondary)]">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {items.map((exec) => {
                      const st = STATUS_META[exec.status];
                      const wfName = workflowNames.get(exec.workflowId);
                      const startedRef = exec.startedAt ?? exec.queuedAt;
                      const detailHref = `/workflows/${exec.workflowId}?mode=runs&executionId=${encodeURIComponent(exec.id)}`;

                      return (
                        <tr
                          key={exec.id}
                          className="h-[var(--table-row-height)] transition-colors hover:bg-[var(--surface-hover)]"
                        >
                          <td className="px-4 py-2 font-mono text-[12px] text-[var(--text)]" title={exec.id}>
                            {formatShortId(exec.id)}
                          </td>
                          <td className="max-w-[240px] px-4 py-2">
                            {wfName ? (
                              <span className="block truncate text-[13px] font-medium text-[var(--text)]">
                                {wfName}
                              </span>
                            ) : (
                              <span className="font-mono text-[12px] text-[var(--text-secondary)]" title={exec.workflowId}>
                                {formatShortId(exec.workflowId)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <StatusBadge tone={st.tone} icon={st.icon} label={st.label} />
                          </td>
                          <td className="px-4 py-2 text-[13px] text-[var(--text-secondary)]">
                            {exec.triggerType}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            <time
                              dateTime={startedRef}
                              title={formatTimestamp(startedRef)}
                              className="text-[12px] text-[var(--text-secondary)]"
                            >
                              {formatRelativeTime(startedRef)}
                            </time>
                          </td>
                          <td className="px-4 py-2 text-right font-mono text-[12px] whitespace-nowrap text-[var(--text)]">
                            {formatDuration(exec.durationMs, exec.startedAt, exec.finishedAt)}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <Button asChild size="sm" variant="secondary">
                              <Link to={detailHref}>
                                <span>Inspect</span>
                                <ExternalLink aria-hidden="true" />
                              </Link>
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {paginationError ? (
                <div role="alert" className="border-t border-[var(--error-border)] bg-[var(--error-subtle)] px-4 py-2 text-[12px] text-[var(--error)]">
                  {paginationError}
                </div>
              ) : null}

              {hasMore ? (
                <div className="flex justify-center border-t border-[var(--border)] bg-[var(--bg)] px-4 py-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isLoadingMore || !nextCursor}
                    onClick={() => nextCursor && void loadPage(nextCursor, true)}
                  >
                    {isLoadingMore ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                    <span>Load more executions</span>
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </main>
    </>
  );
}
