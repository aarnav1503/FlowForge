import {
  AlertTriangle,
  ArrowLeftRight,
  GitCompare,
  Info,
  Minus,
  Pencil,
  Plus,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui";
import { ProposalDiffCanvas } from "@/features/ai-builder/components/proposal-diff-canvas";
import type { FieldDiffItem } from "@/features/ai-builder/proposal-diff";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { mapWorkflowDiffToGraphDiff } from "../compare-mapper";
import type {
  ChangeFilterKind,
  CompareSubTab,
  WorkflowDiffResponseDto,
  WorkflowVersionSummaryDto,
} from "../types";

export interface VersionCompareViewProps {
  versions: WorkflowVersionSummaryDto[];
  fromId: string;
  toId: string;
  onChangeFromId: (id: string) => void;
  onChangeToId: (id: string) => void;
  onSwap: () => void;
  diffResponse: WorkflowDiffResponseDto | null;
  contextGraph?: unknown;
  contextWarning?: string | null;
  isLoading: boolean;
  error: string | null;
}

function formatEdgeEndpoint(edge: Record<string, unknown> | null): string {
  if (!edge) return "—";
  const src = String(edge.source ?? "?");
  const srcH = String(edge.sourceHandle ?? "output");
  const tgt = String(edge.target ?? "?");
  const tgtH = String(edge.targetHandle ?? "input");
  const label = typeof edge.label === "string" && edge.label ? ` "${edge.label}"` : "";
  return `${src}:${srcH} → ${tgt}:${tgtH}${label}`;
}

function FieldChangeCard({ item }: { item: FieldDiffItem }) {
  const tone =
    item.kind === "ADDED"
      ? "border-[var(--success-border)] bg-[var(--success-subtle)]"
      : item.kind === "REMOVED"
        ? "border-[var(--error-border)] bg-[var(--error-subtle)]"
        : "border-[var(--warning-border)] bg-[var(--warning-subtle)]";

  return (
    <div className={`flex flex-col gap-2 rounded-[6px] border p-2.5 text-[12px] ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <code className="font-mono font-semibold text-[var(--text)]">{item.path}</code>
        <span className="font-mono uppercase text-[var(--text-secondary)]">
          {item.kind}
          {item.redacted ? " · redacted" : ""}
        </span>
      </div>
      {item.hasBefore ? (
        <JsonViewer label="Base value" value={item.before} present={item.hasBefore} />
      ) : null}
      {item.hasAfter ? (
        <JsonViewer label="Compared value" value={item.after} present={item.hasAfter} />
      ) : null}
    </div>
  );
}

export function VersionCompareView({
  versions,
  fromId,
  toId,
  onChangeFromId,
  onChangeToId,
  onSwap,
  diffResponse,
  contextGraph,
  contextWarning,
  isLoading,
  error,
}: VersionCompareViewProps) {
  const [subTab, setSubTab] = useState<CompareSubTab>("graph");
  const [changeFilter, setChangeFilter] = useState<ChangeFilterKind>("ALL");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const sameVersionSelected = Boolean(fromId && toId && fromId === toId);

  const mapped = useMemo(() => {
    if (!diffResponse || sameVersionSelected) return null;
    return mapWorkflowDiffToGraphDiff(diffResponse, contextGraph);
  }, [contextGraph, diffResponse, sameVersionSelected]);

  const diff = mapped?.graphDiff ?? null;

  const fromCreatedAt =
    diffResponse?.from.createdAt ?? versions.find((v) => v.id === fromId)?.createdAt ?? null;
  const toCreatedAt =
    diffResponse?.to.createdAt ?? versions.find((v) => v.id === toId)?.createdAt ?? null;

  const filteredNodes = useMemo(() => {
    if (!diff) return [];
    return diff.nodes.filter((n) => {
      if (n.kind === "UNCHANGED") return false;
      return changeFilter === "ALL" || n.kind === changeFilter;
    });
  }, [changeFilter, diff]);

  const filteredEdges = useMemo(() => {
    if (!diff) return [];
    return diff.edges.filter((e) => {
      if (e.kind === "UNCHANGED") return false;
      return changeFilter === "ALL" || e.kind === changeFilter;
    });
  }, [changeFilter, diff]);

  const selectedNodeDiff = selectedNodeId
    ? diff?.nodes.find((n) => n.id === selectedNodeId)
    : undefined;

  const selectedBackendModified = useMemo(() => {
    if (!diffResponse || !selectedNodeId) return null;
    return diffResponse.nodes.modified.find((n) => n.nodeId === selectedNodeId) ?? null;
  }, [diffResponse, selectedNodeId]);

  const focusNode = (nodeId: string, openConfig = false) => {
    setSelectedNodeId(nodeId);
    setSubTab(openConfig ? "configuration" : "graph");
  };

  return (
    <section
      aria-label="Version comparison"
      className="flex flex-col gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      {/* Version selector bar */}
      <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label
              htmlFor="compare-from-select"
              className="text-[12px] font-medium text-[var(--text)]"
            >
              Base version
            </label>
            <Select value={fromId} onValueChange={onChangeFromId}>
              <SelectTrigger id="compare-from-select" className="bg-[var(--surface)]">
                <SelectValue placeholder="Select base version" />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.id} value={v.id} disabled={v.id === toId}>
                    v{v.versionNumber}
                    {v.isActive ? " (active)" : ""}
                    {v.label ? ` — ${v.label}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fromCreatedAt ? (
              <span className="text-[12px] text-[var(--text-secondary)]">
                Created {formatTimestamp(fromCreatedAt)}
              </span>
            ) : null}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onSwap}
            disabled={!fromId || !toId || sameVersionSelected}
            aria-label="Swap base and compared versions"
            className="shrink-0 sm:mb-6"
          >
            <ArrowLeftRight aria-hidden="true" />
            <span>Swap</span>
          </Button>

          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label
              htmlFor="compare-to-select"
              className="text-[12px] font-medium text-[var(--text)]"
            >
              Compared version
            </label>
            <Select value={toId} onValueChange={onChangeToId}>
              <SelectTrigger id="compare-to-select" className="bg-[var(--surface)]">
                <SelectValue placeholder="Select compared version" />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.id} value={v.id} disabled={v.id === fromId}>
                    v{v.versionNumber}
                    {v.isActive ? " (active)" : ""}
                    {v.label ? ` — ${v.label}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {toCreatedAt ? (
              <span className="text-[12px] text-[var(--text-secondary)]">
                Created {formatTimestamp(toCreatedAt)}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Same-version guard */}
      {sameVersionSelected ? (
        <div
          role="note"
          className="flex items-center gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] text-[var(--warning)]"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span>Select two different versions to compare.</span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] text-[var(--error)]"
        >
          {error}
        </div>
      ) : null}

      {isLoading ? (
        <p className="py-8 text-center text-[13px] text-[var(--text-secondary)]">
          Comparing immutable workflow versions...
        </p>
      ) : diff && diffResponse ? (
        <>
          {diffResponse.warnings.length > 0 ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] text-[var(--warning)]"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{diffResponse.warnings.join(" ")}</span>
            </div>
          ) : null}

          {contextWarning ? (
            <div
              role="note"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
            >
              <Info className="mt-0.5 size-4 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
              <span>{contextWarning}</span>
            </div>
          ) : null}

          {/* Grounded change summary from authoritative backend diff */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 font-mono text-[12px]">
            <span className="text-[var(--success)]">+{diff.summary.addedNodes} added nodes</span>
            <span className="text-[var(--error)]">−{diff.summary.removedNodes} removed nodes</span>
            <span className="text-[var(--warning)]">~{diff.summary.modifiedNodes} modified nodes</span>
            <span className="text-[var(--border-control)]">|</span>
            <span className="text-[var(--success)]">+{diff.summary.addedEdges} added edges</span>
            <span className="text-[var(--error)]">−{diff.summary.removedEdges} removed edges</span>
            <span className="text-[var(--warning)]">~{diff.summary.modifiedEdges} modified edges</span>
            {diffResponse.summary.metadataChanges > 0 ? (
              <>
                <span className="text-[var(--border-control)]">|</span>
                <span className="text-[var(--text-secondary)]">
                  ~{diffResponse.summary.metadataChanges} metadata
                </span>
              </>
            ) : null}
          </div>

          <Tabs value={subTab} onValueChange={(v) => setSubTab(v as CompareSubTab)}>
            <TabsList>
              <TabsTrigger value="graph">Graph</TabsTrigger>
              <TabsTrigger value="changes">Changes ({diff.summary.totalChanges})</TabsTrigger>
              <TabsTrigger value="configuration">Configuration</TabsTrigger>
            </TabsList>

            {/* GRAPH TAB */}
            <TabsContent value="graph" className="mt-3">
              <ProposalDiffCanvas
                diff={diff}
                selectedNodeId={selectedNodeId}
                onSelectNode={(id) => setSelectedNodeId(id)}
              />
            </TabsContent>

            {/* CHANGES TAB */}
            <TabsContent value="changes" className="mt-3 flex flex-col gap-3">
              {diffResponse.metadataChanges.length > 0 ? (
                <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px]">
                  <span className="font-semibold text-[var(--text)]">
                    Version metadata changes
                  </span>
                  <ul className="flex flex-col gap-1.5">
                    {diffResponse.metadataChanges.map((meta) => (
                      <li
                        key={meta.field}
                        className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono"
                      >
                        <span className="font-semibold text-[var(--text)]">{meta.field}</span>
                        <span className="text-[var(--text-secondary)] uppercase">
                          {meta.kind}
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          {meta.hasBefore ? String(meta.before ?? "null") : "—"} →{" "}
                          {meta.hasAfter ? String(meta.after ?? "null") : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter changes">
                {(["ALL", "ADDED", "MODIFIED", "REMOVED"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={changeFilter === kind}
                    onClick={() => setChangeFilter(kind)}
                    className={cn(
                      "h-7 cursor-pointer rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors",
                      changeFilter === kind
                        ? "border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]"
                        : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text)]",
                    )}
                  >
                    {kind === "ALL"
                      ? "All"
                      : kind === "ADDED"
                        ? "Added"
                        : kind === "MODIFIED"
                          ? "Modified"
                          : "Removed"}
                  </button>
                ))}
              </div>

              {filteredNodes.length === 0 && filteredEdges.length === 0 ? (
                <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-4 text-center text-[12px] text-[var(--text-secondary)]">
                  {diff.summary.totalChanges === 0
                    ? "These two immutable snapshots have identical nodes, edges, and configurations."
                    : "No changes match the selected filter."}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {filteredNodes.map((node) => {
                    const ref = node.afterNode ?? node.beforeNode ?? {};
                    const label = typeof ref.label === "string" ? ref.label : node.id;
                    const Icon =
                      node.kind === "ADDED" ? Plus : node.kind === "REMOVED" ? Minus : Pencil;
                    const tone =
                      node.kind === "ADDED"
                        ? "success"
                        : node.kind === "REMOVED"
                          ? "error"
                          : "warning";

                    return (
                      <li
                        key={`node-${node.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <StatusBadge tone={tone} icon={Icon} label={node.kind} />
                          <span className="truncate font-medium text-[var(--text)]">{label}</span>
                          <code className="font-mono text-[var(--text-secondary)]">{node.id}</code>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => focusNode(node.id, false)}
                          >
                            Focus in graph
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => focusNode(node.id, true)}
                          >
                            Inspect config
                          </Button>
                        </div>
                      </li>
                    );
                  })}

                  {filteredEdges.map((edge) => {
                    const tone =
                      edge.kind === "ADDED"
                        ? "success"
                        : edge.kind === "REMOVED"
                          ? "error"
                          : "warning";
                    return (
                      <li
                        key={`edge-${edge.id}`}
                        className="flex flex-col gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px]"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge tone={tone} label={`Edge ${edge.kind}`} />
                          <code className="font-mono text-[var(--text)]">{edge.id}</code>
                        </div>
                        {edge.kind === "MODIFIED" ? (
                          <div className="font-mono text-[var(--text-secondary)]">
                            <div>Base: {formatEdgeEndpoint(edge.beforeEdge)}</div>
                            <div>Compared: {formatEdgeEndpoint(edge.afterEdge)}</div>
                          </div>
                        ) : (
                          <div className="font-mono text-[var(--text-secondary)]">
                            {formatEdgeEndpoint(edge.afterEdge ?? edge.beforeEdge)}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>

            {/* CONFIGURATION TAB */}
            <TabsContent value="configuration" className="mt-3 flex flex-col gap-3">
              {!selectedNodeDiff ? (
                <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-5 text-center text-[12px] text-[var(--text-secondary)]">
                  Select a node in the Graph or Changes tab to inspect nested before/after
                  configuration.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                    <code className="font-mono text-[13px] font-semibold text-[var(--text)]">
                      {selectedNodeDiff.id}
                    </code>
                    <StatusBadge
                      tone={
                        selectedNodeDiff.kind === "ADDED"
                          ? "success"
                          : selectedNodeDiff.kind === "REMOVED"
                            ? "error"
                            : selectedNodeDiff.kind === "MODIFIED"
                              ? "warning"
                              : "neutral"
                      }
                      label={selectedNodeDiff.kind}
                    />
                  </div>

                  {selectedBackendModified &&
                  (selectedBackendModified.typeChanged ||
                    selectedBackendModified.versionChanged) ? (
                    <div className="flex flex-wrap gap-3 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 font-mono text-[12px] text-[var(--warning)]">
                      {selectedBackendModified.typeChanged ? (
                        <span>
                          Type: {selectedBackendModified.beforeType ?? "?"} →{" "}
                          {selectedBackendModified.afterType ?? "?"}
                        </span>
                      ) : null}
                      {selectedBackendModified.versionChanged ? (
                        <span>
                          Version: v{selectedBackendModified.beforeVersion ?? "?"} → v
                          {selectedBackendModified.afterVersion ?? "?"}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {selectedNodeDiff.configChanges.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                        Configuration changes
                      </span>
                      {selectedNodeDiff.configChanges.map((item) => (
                        <FieldChangeCard key={`cfg-${item.path}`} item={item} />
                      ))}
                    </div>
                  ) : null}

                  {selectedNodeDiff.metaChanges.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                        Node metadata changes
                      </span>
                      {selectedNodeDiff.metaChanges.map((item) => (
                        <FieldChangeCard key={`meta-${item.path}`} item={item} />
                      ))}
                    </div>
                  ) : null}

                  {selectedNodeDiff.configChanges.length === 0 &&
                  selectedNodeDiff.metaChanges.length === 0 ? (
                    selectedNodeDiff.kind === "ADDED" && selectedNodeDiff.afterNode ? (
                      <JsonViewer
                        label="Added node configuration"
                        value={selectedNodeDiff.afterNode.config ?? {}}
                      />
                    ) : selectedNodeDiff.kind === "REMOVED" && selectedNodeDiff.beforeNode ? (
                      <JsonViewer
                        label="Removed node configuration"
                        value={selectedNodeDiff.beforeNode.config ?? {}}
                      />
                    ) : (
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        No configuration field changes for this node.
                        {selectedNodeDiff.positionChanged ? " Only canvas position changed." : ""}
                      </p>
                    )
                  ) : null}
                </div>
              )}
            </TabsContent>
          </Tabs>
        </>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-6 text-center text-[12px] text-[var(--text-secondary)]">
          <GitCompare className="size-4 text-[var(--icon-muted)]" aria-hidden="true" />
          <span>Choose two distinct versions above to inspect graph and configuration diffs.</span>
        </div>
      )}
    </section>
  );
}
