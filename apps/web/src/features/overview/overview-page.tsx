import { Lock, RefreshCw } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { EmptyState } from "@/components/feedback";
import { PageHeader, useAppShell } from "@/components/layout";
import { Button, StatusBadge } from "@/components/ui";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { NeedsAttentionSection } from "./components/needs-attention-section";
import { OperationalSummarySection } from "./components/operational-summary-section";
import { RecentExecutionsSection } from "./components/recent-executions-section";
import { RecentlyUpdatedWorkflowsSection } from "./components/recently-updated-workflows-section";
import { useOverviewData } from "./use-overview-data";

export function OverviewPage() {
  const { mobileMenuTrigger } = useAppShell();
  const {
    workflows,
    executions,
    failedExecutions,
    workflowNameById,
    isRefreshing,
    isAllUnauthenticated,
    lastUpdatedAt,
    refresh,
    retryWorkflows,
    retryExecutions,
  } = useOverviewData();

  useEffect(() => {
    document.title = "FlowForge — Overview";
  }, []);

  return (
    <>
      <PageHeader
        title="Overview"
        description="Your workflow operations at a glance."
        leading={mobileMenuTrigger}
        actions={
          <Button
            variant="secondary"
            onClick={refresh}
            disabled={isRefreshing}
            aria-label="Refresh overview data"
          >
            <RefreshCw className={cn(isRefreshing && "animate-spin")} aria-hidden="true" />
            <span>{isRefreshing ? "Refreshing" : "Refresh"}</span>
          </Button>
        }
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6">
          <p className="ff-text-supporting text-[var(--text-secondary)] sm:hidden">
            Your workflow operations at a glance.
          </p>

          {isAllUnauthenticated ? (
            <EmptyState
              icon={Lock}
              title="Authentication required"
              description="Sign in is required to load workspace workflows, execution counts, and recent activity. The Overview page is connected to the FlowForge API, and no data is fabricated when unauthenticated."
              meta={<StatusBadge tone="warning" label="Not signed in" />}
              action={
                <>
                  <Button variant="primary" onClick={refresh}>
                    <RefreshCw aria-hidden="true" />
                    <span>Retry</span>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link to="/settings">Settings</Link>
                  </Button>
                </>
              }
            />
          ) : (
            <>
              <NeedsAttentionSection
                failedExecutions={failedExecutions}
                workflowNameById={workflowNameById}
                onRetry={retryExecutions}
              />

              <OperationalSummarySection workflows={workflows} executions={executions} />

              <RecentExecutionsSection
                executions={executions}
                workflowNameById={workflowNameById}
                onRetry={retryExecutions}
              />

              <RecentlyUpdatedWorkflowsSection
                workflows={workflows}
                onRetry={retryWorkflows}
              />

              {lastUpdatedAt ? (
                <footer className="flex items-center justify-end pt-1">
                  <span className="ff-text-supporting text-[var(--text-secondary)]">
                    Last updated{" "}
                    <time dateTime={lastUpdatedAt}>{formatTimestamp(lastUpdatedAt)}</time>
                  </span>
                </footer>
              ) : null}
            </>
          )}
        </div>
      </main>
    </>
  );
}
