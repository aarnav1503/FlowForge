import {
  ArrowLeft,
  CheckCircle2,
  GitCompare,
  History,
  Info,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback";
import { PageHeader, useAppShell } from "@/components/layout";
import { Button, StatusBadge } from "@/components/ui";
import { isValidUuid } from "@/features/editor/graph-utils";
import { getWorkflowStatusPresentation } from "@/features/overview/status-mappers";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import type { WorkflowDetail } from "@/features/workflows/types";
import { getWorkflowById } from "@/features/workflows/workflows-api";
import { ApiError } from "@/lib/api-client";
import { formatShortId, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { VersionCompareView } from "./components/version-compare-view";
import { VersionPreviewCanvas } from "./components/version-preview-canvas";
import { formatVersionSource, inspectSnapshotGraph } from "./snapshot-utils";
import type {
  VersionViewTab,
  WorkflowDiffResponseDto,
  WorkflowVersionDetailDto,
  WorkflowVersionSummaryDto,
} from "./types";
import {
  compareWorkflowVersions,
  getWorkflowVersionSnapshot,
  listWorkflowVersionHistory,
} from "./version-history-api";

export function VersionHistoryPage() {
  const { workflowId } = useParams<{ workflowId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { mobileMenuTrigger } = useAppShell();

  const validWorkflowId = isValidUuid(workflowId);

  const [workflow, setWorkflow] = useState<WorkflowDetail | null>(null);
  const [versions, setVersions] = useState<WorkflowVersionSummaryDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const urlVersionId = searchParams.get("version") ?? "";
  const urlCompareFrom = searchParams.get("compareFrom") ?? "";
  const urlCompareTo = searchParams.get("compareTo") ?? "";

  const [viewTab, setViewTab] = useState<VersionViewTab>(() =>
    urlCompareFrom || urlCompareTo ? "compare" : "detail",
  );

  const [selectedVersionId, setSelectedVersionId] = useState(urlVersionId);
  const [selectedDetail, setSelectedDetail] = useState<WorkflowVersionDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [compareFromId, setCompareFromId] = useState(urlCompareFrom);
  const [compareToId, setCompareToId] = useState(urlCompareTo);
  const [compareDiff, setCompareDiff] = useState<WorkflowDiffResponseDto | null>(null);
  const [compareContextGraph, setCompareContextGraph] = useState<unknown>(undefined);
  const [compareContextWarning, setCompareContextWarning] = useState<string | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const detailSeqRef = useRef(0);
  const compareSeqRef = useRef(0);

  useEffect(() => {
    document.title = workflow
      ? `FlowForge — ${workflow.name} Versions`
      : "FlowForge — Version History";
  }, [workflow]);

  const loadInitial = useCallback(
    async (signal?: AbortSignal) => {
      if (!validWorkflowId) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setError(null);
      try {
        const [wf, listRes] = await Promise.all([
          getWorkflowById(workflowId, { signal }),
          listWorkflowVersionHistory(workflowId, {}, { signal }),
        ]);
        if (signal?.aborted) return;
        setWorkflow(wf);
        setVersions(listRes.items);
        setHasMore(listRes.pageInfo.hasMore);
        setNextCursor(listRes.pageInfo.nextCursor);

        if (listRes.items.length > 0) {
          setSelectedVersionId((prev) =>
            prev && listRes.items.some((v) => v.id === prev)
              ? prev
              : listRes.items[0]?.id ?? "",
          );
          if (listRes.items.length >= 2) {
            setCompareToId((prev) =>
              prev && listRes.items.some((v) => v.id === prev)
                ? prev
                : listRes.items[0]?.id ?? "",
            );
            setCompareFromId((prev) =>
              prev && listRes.items.some((v) => v.id === prev)
                ? prev
                : listRes.items[1]?.id ?? "",
            );
          }
        }
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err : new Error("Failed to load version history."));
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [validWorkflowId, workflowId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadInitial(controller.signal);
    return () => controller.abort();
  }, [loadInitial]);

  // Load selected version detail with stale-response protection (only while viewing Detail tab).
  useEffect(() => {
    if (viewTab !== "detail" || !validWorkflowId || !selectedVersionId) {
      if (!selectedVersionId) setSelectedDetail(null);
      return;
    }
    const seq = ++detailSeqRef.current;
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    setSelectedNodeId(null);

    getWorkflowVersionSnapshot(workflowId, selectedVersionId, { signal: controller.signal })
      .then((detail) => {
        if (controller.signal.aborted || seq !== detailSeqRef.current) return;
        setSelectedDetail(detail);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || seq !== detailSeqRef.current) return;
        setDetailError(err instanceof ApiError ? err.message : "Unable to load version snapshot.");
      })
      .finally(() => {
        if (seq === detailSeqRef.current) {
          setDetailLoading(false);
        }
      });

    return () => controller.abort();
  }, [selectedVersionId, validWorkflowId, viewTab, workflowId]);

  // Load authoritative backend diff (and optional base snapshot strictly for unchanged canvas context).
  useEffect(() => {
    if (
      viewTab !== "compare" ||
      !validWorkflowId ||
      !compareFromId ||
      !compareToId ||
      compareFromId === compareToId
    ) {
      setCompareDiff(null);
      setCompareContextGraph(undefined);
      setCompareContextWarning(null);
      setCompareError(null);
      setCompareLoading(false);
      return;
    }
    const seq = ++compareSeqRef.current;
    const controller = new AbortController();
    setCompareLoading(true);
    setCompareError(null);
    setCompareDiff(null);
    setCompareContextGraph(undefined);
    setCompareContextWarning(null);

    compareWorkflowVersions(workflowId, compareFromId, compareToId, {
      signal: controller.signal,
    })
      .then((diffRes) => {
        if (controller.signal.aborted || seq !== compareSeqRef.current) return;
        setCompareDiff(diffRes);
        setCompareLoading(false);

        const hasUnchanged =
          diffRes.summary.unchangedNodes > 0 || diffRes.summary.unchangedEdges > 0;
        if (!hasUnchanged) return;

        // WorkflowDiffResponseDto omits unchanged node/edge objects; fetch only the base
        // snapshot to render read-only unchanged context on the canvas without recomputing diffs.
        getWorkflowVersionSnapshot(workflowId, compareFromId, {
          signal: controller.signal,
        })
          .then((baseSnapshot) => {
            if (controller.signal.aborted || seq !== compareSeqRef.current) return;
            setCompareContextGraph(baseSnapshot.graphJson);
          })
          .catch(() => {
            if (controller.signal.aborted || seq !== compareSeqRef.current) return;
            setCompareContextWarning(
              "Unchanged context nodes could not be loaded. Showing all backend-reported changes.",
            );
          });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || seq !== compareSeqRef.current) return;
        setCompareError(
          err instanceof ApiError ? err.message : "Unable to compare workflow versions.",
        );
        setCompareLoading(false);
      });

    return () => controller.abort();
  }, [compareFromId, compareToId, validWorkflowId, viewTab, workflowId]);

  const handleLoadMore = async () => {
    if (!validWorkflowId || !nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const res = await listWorkflowVersionHistory(workflowId, { cursor: nextCursor });
      setVersions((prev) => {
        const byId = new Map(prev.map((v) => [v.id, v]));
        for (const item of res.items) byId.set(item.id, item);
        return [...byId.values()].sort((a, b) => b.versionNumber - a.versionNumber);
      });
      setHasMore(res.pageInfo.hasMore);
      setNextCursor(res.pageInfo.nextCursor);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleSelectVersion = (versionId: string) => {
    setSelectedVersionId(versionId);
    setViewTab("detail");
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("version", versionId);
      next.delete("compareFrom");
      next.delete("compareTo");
      return next;
    }, { replace: true });
  };

  const handleOpenCompareTab = () => {
    setViewTab("compare");
    if (compareFromId && compareToId) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("compareFrom", compareFromId);
        next.set("compareTo", compareToId);
        return next;
      }, { replace: true });
    }
  };

  const detailInspection = useMemo(
    () => (selectedDetail ? inspectSnapshotGraph(selectedDetail.graphJson) : null),
    [selectedDetail],
  );

  const selectedRawNode = useMemo(() => {
    if (!detailInspection?.valid || !selectedNodeId) return null;
    return detailInspection.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [detailInspection, selectedNodeId]);

  const latestVersionNumber = useMemo(
    () => versions.reduce((max, v) => Math.max(max, v.versionNumber), workflow?.latestVersionNumber ?? 0),
    [versions, workflow?.latestVersionNumber],
  );
  const activeVersion = useMemo(
    () => versions.find((v) => v.isActive) ?? null,
    [versions],
  );

  if (!validWorkflowId) {
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
        <div className="w-full max-w-[480px]">
          <ErrorState
            title="Invalid workflow ID"
            description="The workflow identifier in the URL is not a valid UUID."
            action={
              <Button asChild variant="secondary">
                <Link to="/workflows">
                  <ArrowLeft aria-hidden="true" />
                  <span>Back to Workflows</span>
                </Link>
              </Button>
            }
          />
        </div>
      </main>
    );
  }

  const wfStatus = workflow ? getWorkflowStatusPresentation(workflow.status) : null;
  const editorHref = `/workflows/${encodeURIComponent(workflowId)}`;

  return (
    <>
      <PageHeader
        title={workflow ? `${workflow.name} — Version History` : "Version History"}
        description="Immutable snapshots — saved versions cannot be edited or overwritten."
        breadcrumbs={[
          { label: "Workflows", to: "/workflows" },
          ...(workflow ? [{ label: workflow.name, to: editorHref }] : []),
        ]}
        leading={mobileMenuTrigger}
        metadata={
          <div className="flex items-center gap-2">
            {wfStatus ? (
              <StatusBadge tone={wfStatus.tone} icon={wfStatus.icon} label={wfStatus.label} />
            ) : null}
            {!isLoading && !error ? (
              <StatusBadge
                tone="neutral"
                label={`${versions.length}${hasMore ? "+" : ""} version${versions.length === 1 ? "" : "s"}`}
              />
            ) : null}
          </div>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => void loadInitial()} disabled={isLoading}>
              <RefreshCw className={cn(isLoading && "animate-spin")} aria-hidden="true" />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link to={editorHref}>
                <ArrowLeft aria-hidden="true" />
                <span>Back to editor</span>
              </Link>
            </Button>
          </div>
        }
      />

      <main className="flex-1 overflow-y-auto bg-[var(--bg)] p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4">
          {isLoading ? (
            <LoadingState label="Loading version history" description="Fetching immutable snapshots..." />
          ) : error ? (
            <ErrorState
              title="Unable to load version history"
              description={error instanceof ApiError ? error.message : error.message}
              action={
                <Button variant="primary" onClick={() => void loadInitial()}>
                  Retry
                </Button>
              }
            />
          ) : (
            <>
              {/* Clear Draft vs Saved vs Active distinction */}
              {workflow ? (
                <div
                  role="note"
                  className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[12px] leading-[18px]"
                >
                  <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <Info className="size-3.5 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                    <span>
                      <strong className="text-[var(--text)]">Current editable draft:</strong>{" "}
                      <code className="font-mono text-[var(--text)]">r{workflow.draftRevision}</code>
                    </span>
                  </div>
                  <span>
                    <strong className="text-[var(--text)]">Latest saved snapshot:</strong>{" "}
                    <code className="font-mono text-[var(--text)]">
                      {latestVersionNumber > 0 ? `v${latestVersionNumber}` : "None"}
                    </code>
                  </span>
                  <span>
                    <strong className="text-[var(--text)]">Active version:</strong>{" "}
                    <code className="font-mono text-[var(--text)]">
                      {activeVersion
                        ? `v${activeVersion.versionNumber}`
                        : workflow.activeVersionId
                          ? formatShortId(workflow.activeVersionId)
                          : "None assigned"}
                    </code>
                  </span>
                </div>
              ) : null}

              {versions.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No saved versions yet"
                  description="Immutable version snapshots are created when you save a version or execute a workflow. The current editable draft is separate from saved history."
                  action={
                    <Button asChild variant="secondary">
                      <Link to={editorHref}>Open workflow editor</Link>
                    </Button>
                  }
                />
              ) : (
                <>
                  {/* Detail | Compare switch */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="group"
                      aria-label="Version history view"
                      className="flex items-center rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={viewTab === "detail"}
                        onClick={() => setViewTab("detail")}
                        className={cn(
                          "h-7 cursor-pointer rounded-[6px] px-3 text-[12px] transition-colors",
                          viewTab === "detail"
                            ? "bg-[var(--accent-subtle)] font-medium text-[var(--accent)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text)]",
                        )}
                      >
                        Snapshot detail
                      </button>
                      <button
                        type="button"
                        aria-pressed={viewTab === "compare"}
                        disabled={versions.length < 2}
                        onClick={handleOpenCompareTab}
                        className={cn(
                          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-3 text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                          viewTab === "compare"
                            ? "bg-[var(--accent-subtle)] font-medium text-[var(--accent)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text)]",
                        )}
                      >
                        <GitCompare className="size-3.5" aria-hidden="true" />
                        <span>Compare versions</span>
                      </button>
                    </div>
                  </div>

                  {viewTab === "compare" ? (
                    <VersionCompareView
                      versions={versions}
                      fromId={compareFromId}
                      toId={compareToId}
                      onChangeFromId={(id) => {
                        setCompareFromId(id);
                        setSearchParams((prev) => {
                          const next = new URLSearchParams(prev);
                          next.set("compareFrom", id);
                          if (compareToId) next.set("compareTo", compareToId);
                          return next;
                        }, { replace: true });
                      }}
                      onChangeToId={(id) => {
                        setCompareToId(id);
                        setSearchParams((prev) => {
                          const next = new URLSearchParams(prev);
                          if (compareFromId) next.set("compareFrom", compareFromId);
                          next.set("compareTo", id);
                          return next;
                        }, { replace: true });
                      }}
                      onSwap={() => {
                        const nextFrom = compareToId;
                        const nextTo = compareFromId;
                        setCompareFromId(nextFrom);
                        setCompareToId(nextTo);
                        setSearchParams((prev) => {
                          const next = new URLSearchParams(prev);
                          if (nextFrom) next.set("compareFrom", nextFrom);
                          else next.delete("compareFrom");
                          if (nextTo) next.set("compareTo", nextTo);
                          else next.delete("compareTo");
                          return next;
                        }, { replace: true });
                      }}
                      diffResponse={compareDiff}
                      contextGraph={compareContextGraph}
                      contextWarning={compareContextWarning}
                      isLoading={compareLoading}
                      error={compareError}
                    />
                  ) : (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
                      {/* Version list */}
                      <aside
                        aria-label="Version timeline"
                        className="flex max-h-[680px] flex-col overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]"
                      >
                        <div className="border-b border-[var(--border)] px-3.5 py-2.5 text-[12px] font-semibold text-[var(--text)]">
                          Snapshots (newest first)
                        </div>
                        <ul className="flex-1 divide-y divide-[var(--border)] overflow-y-auto">
                          {versions.map((ver) => {
                            const isSelected = ver.id === selectedVersionId;
                            const isLatest = ver.versionNumber === latestVersionNumber;
                            return (
                              <li key={ver.id}>
                                <button
                                  type="button"
                                  aria-current={isSelected ? "true" : undefined}
                                  onClick={() => handleSelectVersion(ver.id)}
                                  className={cn(
                                    "flex w-full cursor-pointer flex-col gap-1 px-3.5 py-3 text-left transition-colors hover:bg-[var(--surface-hover)]",
                                    isSelected && "bg-[var(--accent-subtle)]/70",
                                  )}
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-[13px] font-semibold text-[var(--text)]">
                                      v{ver.versionNumber}
                                    </span>
                                    {ver.isActive ? (
                                      <StatusBadge tone="success" icon={CheckCircle2} label="Active" />
                                    ) : null}
                                    {isLatest ? (
                                      <StatusBadge tone="info" label="Latest" />
                                    ) : !ver.isActive ? (
                                      <StatusBadge tone="neutral" label="Historical" />
                                    ) : null}
                                  </div>
                                  {ver.label ? (
                                    <span className="truncate text-[12px] font-medium text-[var(--text)]">
                                      {ver.label}
                                    </span>
                                  ) : null}
                                  <span className="text-[12px] text-[var(--text-secondary)]">
                                    {formatTimestamp(ver.createdAt)}
                                    {ver.createdBy ? ` · ${ver.createdBy.displayName}` : ""}
                                  </span>
                                  <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                                    {formatVersionSource(ver.source)}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                        {hasMore ? (
                          <div className="border-t border-[var(--border)] p-2.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              className="w-full"
                              disabled={isLoadingMore}
                              onClick={() => void handleLoadMore()}
                            >
                              {isLoadingMore ? (
                                <Loader2 className="animate-spin" aria-hidden="true" />
                              ) : null}
                              <span>Load more versions</span>
                            </Button>
                          </div>
                        ) : null}
                      </aside>

                      {/* Selected version detail */}
                      <section
                        aria-label="Version detail"
                        className="flex flex-col gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
                      >
                        {detailLoading ? (
                          <LoadingState label="Loading snapshot" description="Reading immutable graph..." />
                        ) : detailError ? (
                          <ErrorState title="Unable to load version detail" description={detailError} />
                        ) : selectedDetail && detailInspection ? (
                          <>
                            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
                              <div className="flex flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h2 className="ff-text-section-title font-mono text-[var(--text)]">
                                    v{selectedDetail.versionNumber}
                                  </h2>
                                  {selectedDetail.isActive ? (
                                    <StatusBadge tone="success" icon={CheckCircle2} label="Active version" />
                                  ) : null}
                                  {selectedDetail.versionNumber === latestVersionNumber ? (
                                    <StatusBadge tone="info" label="Latest version" />
                                  ) : (
                                    <StatusBadge tone="neutral" label="Historical version" />
                                  )}
                                </div>
                                {selectedDetail.label ? (
                                  <p className="text-[13px] font-medium text-[var(--text)]">
                                    {selectedDetail.label}
                                  </p>
                                ) : null}
                                {selectedDetail.changeDescription ? (
                                  <p className="text-[12px] text-[var(--text-secondary)]">
                                    {selectedDetail.changeDescription}
                                  </p>
                                ) : null}
                              </div>
                            </div>

                            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px] sm:grid-cols-4">
                              <div>
                                <dt className="text-[var(--text-secondary)]">Created</dt>
                                <dd className="text-[var(--text)]">
                                  {formatTimestamp(selectedDetail.createdAt)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[var(--text-secondary)]">Source</dt>
                                <dd className="text-[var(--text)]">
                                  {formatVersionSource(selectedDetail.source)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[var(--text-secondary)]">Creator</dt>
                                <dd className="text-[var(--text)]">
                                  {selectedDetail.createdBy?.displayName ?? "Unknown"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-[var(--text-secondary)]">Snapshot graph</dt>
                                <dd className="font-mono text-[var(--text)]">
                                  {detailInspection.valid
                                    ? `${detailInspection.nodeCount} nodes, ${detailInspection.edgeCount} edges`
                                    : "Invalid"}
                                </dd>
                              </div>
                            </dl>

                            <VersionPreviewCanvas
                              inspection={detailInspection}
                              versionNumber={selectedDetail.versionNumber}
                              selectedNodeId={selectedNodeId}
                              onSelectNode={setSelectedNodeId}
                            />

                            {selectedRawNode ? (
                              <JsonViewer
                                label={`Node configuration — ${String(selectedRawNode.id)} (read-only)`}
                                value={selectedRawNode.config ?? {}}
                              />
                            ) : null}

                            <div className="font-mono text-[12px] text-[var(--text-secondary)]">
                              Hash: {formatShortId(selectedDetail.graphHash)} · ID:{" "}
                              {selectedDetail.id}
                            </div>
                          </>
                        ) : (
                          <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">
                            Select a version from the list to inspect its immutable snapshot.
                          </p>
                        )}
                      </section>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </main>
    </>
  );
}
