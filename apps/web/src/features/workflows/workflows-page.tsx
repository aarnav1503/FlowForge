import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Plus,
  RefreshCw,
  SearchX,
  ShieldAlert,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState } from "@/components/feedback";
import { PageHeader, useAppShell } from "@/components/layout";
import { Button, IconButton, StatusBadge } from "@/components/ui";
import { CreateWorkflowDialog } from "./components/create-workflow-dialog";
import { DeleteWorkflowDialog } from "./components/delete-workflow-dialog";
import { EditWorkflowDialog } from "./components/edit-workflow-dialog";
import { WorkflowDetailsDialog } from "./components/workflow-details-dialog";
import { WorkflowsTableSkeleton } from "./components/workflows-skeleton";
import { WorkflowsTable } from "./components/workflows-table";
import { WorkflowsToolbar } from "./components/workflows-toolbar";
import type { WorkflowSummary } from "./types";
import { useWorkflowsData } from "./use-workflows-data";

export function WorkflowsPage() {
  const { mobileMenuTrigger } = useAppShell();
  const data = useWorkflowsData();

  const [createOpen, setCreateOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<WorkflowSummary | null>(null);
  const [editTarget, setEditTarget] = useState<WorkflowSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkflowSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    document.title = "FlowForge — Workflows";
  }, []);

  const hasActiveFilters = Boolean(data.appliedSearch || data.searchInput.trim() || data.statusFilter !== "ALL");
  const showEmptyWorkspace =
    !data.isLoading && !data.error && !hasActiveFilters && data.sortedItems.length === 0;
  const showNoMatches =
    !data.isLoading && !data.error && hasActiveFilters && data.sortedItems.length === 0;

  return (
    <>
      <PageHeader
        title="Workflows"
        description="Create, organize and manage your workflows."
        leading={mobileMenuTrigger}
        actions={
          <Button
            variant="primary"
            onClick={() => setCreateOpen(true)}
            disabled={data.isUnauthenticated || data.isForbidden}
          >
            <Plus aria-hidden="true" />
            <span>Create workflow</span>
          </Button>
        }
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-4">
          <p className="ff-text-supporting text-[var(--text-secondary)] sm:hidden">
            Create, organize and manage your workflows.
          </p>

          {notice ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--success-border)] bg-[var(--success-subtle)] px-3 py-2 text-[13px] leading-[20px] text-[var(--success)]"
            >
              <span>{notice}</span>
              <IconButton
                size="sm"
                variant="ghost"
                aria-label="Dismiss notification"
                onClick={() => setNotice(null)}
              >
                <X className="size-3.5" aria-hidden="true" />
              </IconButton>
            </div>
          ) : null}

          {data.isUnauthenticated ? (
            <EmptyState
              icon={Lock}
              title="Authentication required"
              description="Sign in is required to list, create, update, or delete workflows in your workspace. This page is connected to the FlowForge workflow API, and no sample workflows are shown when unauthenticated."
              meta={<StatusBadge tone="warning" label="Not signed in" />}
              action={
                <>
                  <Button variant="primary" onClick={data.refresh}>
                    <RefreshCw aria-hidden="true" />
                    <span>Retry</span>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link to="/settings">Settings</Link>
                  </Button>
                </>
              }
            />
          ) : data.isForbidden ? (
            <ErrorState
              title="Access denied"
              description={
                data.error?.message ||
                "You do not have permission to view workflows in this workspace."
              }
              action={
                <Button variant="secondary" onClick={data.refresh}>
                  <ShieldAlert aria-hidden="true" />
                  <span>Retry</span>
                </Button>
              }
            />
          ) : (
            <>
              <WorkflowsToolbar
                searchInput={data.searchInput}
                onSearchChange={data.setSearchInput}
                statusFilter={data.statusFilter}
                onStatusFilterChange={data.setStatusFilter}
                sortBy={data.sortBy}
                onSortChange={data.setSortBy}
                onClearFilters={data.clearFilters}
                hasActiveFilters={hasActiveFilters}
              />

              {data.isLoading ? (
                <WorkflowsTableSkeleton rows={5} />
              ) : data.error ? (
                <ErrorState
                  title="Unable to load workflows"
                  description={data.error.message}
                  action={
                    <Button variant="secondary" onClick={data.refresh}>
                      Retry
                    </Button>
                  }
                />
              ) : showEmptyWorkspace ? (
                <EmptyState
                  icon={Workflow}
                  title="No workflows yet"
                  description="Create your first draft workflow to organize automation logic and prepare it for future editing and execution."
                  action={
                    <Button variant="primary" onClick={() => setCreateOpen(true)}>
                      <Plus aria-hidden="true" />
                      <span>Create workflow</span>
                    </Button>
                  }
                />
              ) : showNoMatches ? (
                <EmptyState
                  icon={SearchX}
                  title="No matching workflows"
                  description="No workflows matched your current search or status filter."
                  action={
                    <Button variant="secondary" onClick={data.clearFilters}>
                      Clear search and filters
                    </Button>
                  }
                />
              ) : (
                <>
                  {data.paginationError ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)]"
                    >
                      <span>Failed to load page: {data.paginationError.message}</span>
                      <Button variant="secondary" size="sm" onClick={data.retryPagination}>
                        Retry
                      </Button>
                    </div>
                  ) : null}

                  <div className={data.isFetching ? "opacity-70 transition-opacity" : undefined}>
                    <WorkflowsTable
                      workflows={data.sortedItems}
                      onInspect={setInspectTarget}
                      onEdit={setEditTarget}
                      onDelete={setDeleteTarget}
                    />
                  </div>

                  {/* Pagination bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="ff-text-supporting text-[var(--text-secondary)]">
                      Page <span className="font-mono text-[var(--text)]">{data.pageNumber}</span>
                      {data.sortBy !== "updated_desc" ? " · Sorting applies to current page" : ""}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={data.goPrevPage}
                        disabled={!data.hasPrevPage || data.isFetching}
                      >
                        <ChevronLeft aria-hidden="true" />
                        <span>Previous</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={data.goNextPage}
                        disabled={!data.hasNextPage || data.isFetching}
                      >
                        <span>Next</span>
                        <ChevronRight aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </main>

      <CreateWorkflowDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(created) => {
          setNotice(`Created workflow "${created.name}".`);
          data.refresh();
        }}
      />

      <WorkflowDetailsDialog
        workflow={inspectTarget}
        open={inspectTarget !== null}
        onOpenChange={(open) => {
          if (!open) setInspectTarget(null);
        }}
      />

      <EditWorkflowDialog
        workflow={editTarget}
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
        onUpdated={(updated) => {
          setNotice(`Updated workflow "${updated.name}".`);
          data.refresh();
        }}
        onConflictReload={data.refresh}
      />

      <DeleteWorkflowDialog
        workflow={deleteTarget}
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onDeleted={() => {
          const name = deleteTarget?.name;
          setNotice(name ? `Deleted workflow "${name}".` : "Workflow deleted.");
          data.refresh();
        }}
      />
    </>
  );
}
