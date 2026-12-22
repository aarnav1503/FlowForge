import { ArrowRight, History, Lock, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback";
import { PageHeader, useAppShell } from "@/components/layout";
import { Button, StatusBadge } from "@/components/ui";
import type { WorkflowSummary } from "@/features/workflows/types";
import { listWorkflows } from "@/features/workflows/workflows-api";
import { isUnauthenticatedError } from "@/lib/api-client";
import { formatRelativeTime } from "@/lib/format";

export function VersionHistoryIndexPage() {
  const { mobileMenuTrigger } = useAppShell();
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    document.title = "FlowForge — Version History";
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await listWorkflows({ limit: 50, signal });
      if (!signal?.aborted) setWorkflows(res.items);
    } catch (err) {
      if (!signal?.aborted) {
        setError(err instanceof Error ? err : new Error("Failed to load workflows."));
      }
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Version History"
        description="Browse immutable snapshots and visually compare saved workflow versions."
        leading={mobileMenuTrigger}
        actions={
          <Button variant="secondary" onClick={() => void load()} disabled={isLoading}>
            <RefreshCw aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />
      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4">
          {isLoading ? (
            <LoadingState label="Loading workflows" description="Finding workflows with saved versions..." />
          ) : error ? (
            isUnauthenticatedError(error) ? (
              <EmptyState
                icon={Lock}
                title="Authentication required"
                description="Sign in is required to browse workflow version history."
                meta={<StatusBadge tone="warning" label="Not signed in" />}
                action={
                  <Button variant="primary" onClick={() => void load()}>
                    Retry
                  </Button>
                }
              />
            ) : (
              <ErrorState
                title="Unable to load workflows"
                description={error.message}
                action={<Button onClick={() => void load()}>Retry</Button>}
              />
            )
          ) : workflows.length === 0 ? (
            <EmptyState
              icon={History}
              title="No workflows yet"
              description="Create a workflow to start capturing immutable version snapshots."
              action={
                <Button asChild variant="secondary">
                  <Link to="/workflows">Go to Workflows</Link>
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
              {workflows.map((wf) => (
                <li
                  key={wf.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-medium text-[var(--text)]">
                      {wf.name}
                    </span>
                    <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                      Draft r{wf.draftRevision} ·{" "}
                      {wf.latestVersionNumber > 0
                        ? `Latest v${wf.latestVersionNumber}`
                        : "No saved versions"}{" "}
                      · Updated {formatRelativeTime(wf.updatedAt)}
                    </span>
                  </div>
                  <Button asChild size="sm" variant="secondary">
                    <Link to={`/workflows/${encodeURIComponent(wf.id)}/versions`}>
                      <span>View history</span>
                      <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
    </>
  );
}
