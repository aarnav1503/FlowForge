import type { WorkflowNode } from "@flowforge/workflow-schema";
import {
  Activity,
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  History,
  Info,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Stethoscope,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  Textarea,
  type StatusTone,
} from "@/components/ui";
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import { formatDuration, formatRelativeTime, formatShortId, formatTimestamp } from "@/lib/format";
import {
  EXECUTION_STATUSES,
  isTerminalExecutionStatus,
  type ExecutionStatus,
  type NodeExecutionDto,
  type NodeExecutionStatus,
} from "../types";
import type { UseExecutionStateResult } from "../use-execution-state";
import { RealtimeStatusBadge } from "./realtime-status-badge";

function getExecStatusMeta(status: ExecutionStatus): {
  tone: StatusTone;
  label: string;
  icon: typeof CheckCircle2;
} {
  switch (status) {
    case "COMPLETED":
      return { tone: "success", label: "Succeeded", icon: CheckCircle2 };
    case "FAILED":
      return { tone: "error", label: "Failed", icon: XCircle };
    case "CANCELLED":
      return { tone: "neutral", label: "Cancelled", icon: Ban };
    case "WAITING":
      return { tone: "warning", label: "Waiting", icon: Clock };
    case "RUNNING":
      return { tone: "info", label: "Running", icon: Loader2 };
    default:
      return { tone: "neutral", label: "Queued", icon: Clock };
  }
}

function getNodeStatusMeta(status: NodeExecutionStatus): {
  tone: StatusTone;
  label: string;
  icon: typeof CheckCircle2;
} {
  switch (status) {
    case "COMPLETED":
      return { tone: "success", label: "Succeeded", icon: CheckCircle2 };
    case "FAILED":
      return { tone: "error", label: "Failed", icon: XCircle };
    case "SKIPPED":
      return { tone: "neutral", label: "Skipped", icon: Ban };
    case "CANCELLED":
      return { tone: "neutral", label: "Cancelled", icon: Ban };
    case "WAITING":
      return { tone: "warning", label: "Waiting", icon: Clock };
    case "RUNNING":
      return { tone: "info", label: "Running", icon: Loader2 };
    default:
      return { tone: "neutral", label: "Pending", icon: Clock };
  }
}

export interface RunsPanelProps {
  executionState: UseExecutionStateResult;
  workflowNodes: WorkflowNode[];
  selectedNodeId: string | null;
  selectedNodeAttempts: NodeExecutionDto[];
  hasExplicitEdgeHandles: boolean;
  inDrawer?: boolean;
}

export function RunsPanel({
  executionState,
  workflowNodes,
  selectedNodeId,
  selectedNodeAttempts,
  hasExplicitEdgeHandles,
  inDrawer = false,
}: RunsPanelProps) {
  const [activeTab, setActiveTab] = useState("run");
  const [selectedAttemptNum, setSelectedAttemptNum] = useState<number | null>(null);
  const [confirmExecuteOpen, setConfirmExecuteOpen] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const activeExec = executionState.activeExecution;
  const selectedNode = workflowNodes.find((n) => n.id === selectedNodeId) ?? null;

  // Auto-switch to Node tab when selecting a node while viewing a real execution.
  useEffect(() => {
    if (selectedNodeId && activeExec) {
      setActiveTab("node");
    }
  }, [activeExec, selectedNodeId]);

  useEffect(() => {
    if (selectedNodeAttempts.length > 0) {
      const latest = selectedNodeAttempts[selectedNodeAttempts.length - 1];
      setSelectedAttemptNum(latest?.attempt ?? null);
    } else {
      setSelectedAttemptNum(null);
    }
  }, [selectedNodeId, selectedNodeAttempts]);

  const activeAttempt =
    selectedNodeAttempts.find((a) => a.attempt === selectedAttemptNum) ??
    selectedNodeAttempts[selectedNodeAttempts.length - 1];

  const isTerminal = activeExec ? isTerminalExecutionStatus(activeExec.status) : true;
  const canStart = !executionState.isStarting && executionState.triggerInputValidation.valid;

  return (
    <aside
      aria-label="Live execution panel"
      className="flex h-full min-h-0 flex-col overflow-x-hidden bg-[var(--surface)]"
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] p-4 ${inDrawer ? "pr-14" : ""}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-[var(--success-subtle)] text-[var(--success)]">
            <Activity className="size-4" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col">
            <h2 className="ff-text-section-title truncate text-[var(--text)]">Live Runs</h2>
            <p className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
              Real production execution data
            </p>
          </div>
        </div>
        <RealtimeStatusBadge state={executionState.connectionState} />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="run">Run</TabsTrigger>
          <TabsTrigger value="node">Node</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        {/* RUN TAB */}
        <TabsContent value="run" className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {executionState.activeError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)]"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{executionState.activeError}</span>
            </div>
          ) : null}

          {executionState.subscribeError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--warning)]"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{executionState.subscribeError}</span>
            </div>
          ) : null}

          {/* Selected execution summary */}
          {activeExec ? (
            <div className="flex flex-col gap-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px] leading-[18px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-medium text-[var(--text)]">
                  {formatShortId(activeExec.id)}
                </span>
                {(() => {
                  const st = getExecStatusMeta(activeExec.status);
                  return <StatusBadge tone={st.tone} icon={st.icon} label={st.label} />;
                })()}
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <dt className="text-[var(--text-secondary)]">Trigger</dt>
                <dd className="text-[var(--text)]">{activeExec.triggerType}</dd>
                <dt className="text-[var(--text-secondary)]">Version ID</dt>
                <dd className="truncate font-mono text-[var(--text)]" title={activeExec.workflowVersionId}>
                  {formatShortId(activeExec.workflowVersionId)}
                </dd>
                <dt className="text-[var(--text-secondary)]">Queued</dt>
                <dd className="text-[var(--text)]">{formatTimestamp(activeExec.queuedAt)}</dd>
                {activeExec.startedAt ? (
                  <>
                    <dt className="text-[var(--text-secondary)]">Started</dt>
                    <dd className="text-[var(--text)]">{formatTimestamp(activeExec.startedAt)}</dd>
                  </>
                ) : null}
                {activeExec.finishedAt ? (
                  <>
                    <dt className="text-[var(--text-secondary)]">Finished</dt>
                    <dd className="text-[var(--text)]">{formatTimestamp(activeExec.finishedAt)}</dd>
                  </>
                ) : null}
                <dt className="text-[var(--text-secondary)]">Duration</dt>
                <dd className="font-mono text-[var(--text)]">
                  {formatDuration(activeExec.durationMs, activeExec.startedAt, activeExec.finishedAt)}
                </dd>
              </dl>

              {activeExec.progress ? (
                <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-[var(--border)] pt-2 font-mono text-[12px]">
                  <span className="text-[var(--success)]">
                    {activeExec.progress.completedNodes} ok
                  </span>
                  <span className="text-[var(--error)]">
                    {activeExec.progress.failedNodes} failed
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    {activeExec.progress.skippedNodes} skipped
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    / {activeExec.progress.totalNodes} nodes
                  </span>
                </div>
              ) : null}

              {activeExec.errorMessage ? (
                <p className="rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-2.5 py-1.5 text-[var(--error)]">
                  {activeExec.errorCode ? (
                    <code className="mr-1.5 font-mono font-semibold">{activeExec.errorCode}</code>
                  ) : null}
                  {activeExec.errorMessage}
                </p>
              ) : null}

              {!hasExplicitEdgeHandles && activeExec.nodeExecutions.length > 0 ? (
                <p className="flex items-start gap-1 text-[var(--text-secondary)]">
                  <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Explicit edge-handle data is unavailable for this execution; edges are not
                    inferred from endpoint states.
                  </span>
                </p>
              ) : null}

              {!isTerminal ? (
                <div className="flex items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={executionState.isCancelling}
                    onClick={() => setConfirmCancelOpen(true)}
                  >
                    <Square aria-hidden="true" />
                    <span>{executionState.isCancelling ? "Cancelling..." : "Cancel run"}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void executionState.refreshActiveExecution()}
                  >
                    <RefreshCw aria-hidden="true" />
                    <span>Refresh</span>
                  </Button>
                </div>
              ) : activeExec.status === "FAILED" || activeExec.status === "CANCELLED" ? (
                <div className="pt-1">
                  <Button asChild size="sm" variant="secondary">
                    <Link to={`/executions/${encodeURIComponent(activeExec.id)}/diagnose`}>
                      <Stethoscope aria-hidden="true" />
                      <span>Diagnose failure</span>
                    </Link>
                  </Button>
                </div>
              ) : null}

              {executionState.cancelError ? (
                <p role="alert" className="text-[var(--error)]">
                  {executionState.cancelError}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px] leading-[18px] text-[var(--text-secondary)]">
              Select a run from <strong className="text-[var(--text)]">History</strong> or start a
              new live execution below.
            </div>
          )}

          {/* Start live execution (real POST /workflows/:id/execute) */}
          <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
            <span className="text-[12px] leading-[16px] font-semibold text-[var(--text)]">
              Start live execution
            </span>
            <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
              Snapshots the current draft and enqueues a real execution on the worker. To dry-run
              without side effects, switch to <strong className="text-[var(--text)]">Simulate</strong>.
            </p>
            <Textarea
              id="runs-trigger-input"
              aria-label="Live execution trigger payload (JSON)"
              mono
              rows={4}
              value={executionState.triggerInputText}
              invalid={!executionState.triggerInputValidation.valid}
              onChange={(e) => executionState.setTriggerInputText(e.target.value)}
              placeholder='{"key": "value"}'
            />
            {!executionState.triggerInputValidation.valid ? (
              <p role="alert" className="text-[12px] text-[var(--error)]">
                {executionState.triggerInputValidation.error}
              </p>
            ) : null}
            {executionState.startError ? (
              <p role="alert" className="text-[12px] text-[var(--error)]">
                {executionState.startError}
              </p>
            ) : null}
            <Button
              variant="primary"
              disabled={!canStart}
              onClick={() => setConfirmExecuteOpen(true)}
            >
              {executionState.isStarting ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden="true" />
                  <span>Starting...</span>
                </>
              ) : (
                <>
                  <Play aria-hidden="true" />
                  <span>Execute workflow</span>
                </>
              )}
            </Button>
            <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
              No in-place retry endpoint exists in the backend API; executing again creates a new
              execution record.
            </p>
          </div>
        </TabsContent>

        {/* NODE TAB */}
        <TabsContent value="node" className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {!selectedNode ? (
            <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">
              Select a node on the canvas to inspect its real execution record.
            </p>
          ) : !activeAttempt ? (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] font-medium text-[var(--text)]">
                {selectedNode.label || selectedNode.type}
              </p>
              <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                {activeExec
                  ? "No execution record exists for this node in the selected run."
                  : "Select or start an execution to inspect node-level inputs and outputs."}
              </p>
            </div>
          ) : (
            (() => {
              const st = getNodeStatusMeta(activeAttempt.status);
              return (
                <>
                  <div className="flex flex-col gap-2 border-b border-[var(--border)] pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                        {selectedNode.label || activeAttempt.nodeType}
                      </span>
                      <StatusBadge tone={st.tone} icon={st.icon} label={st.label} />
                    </div>
                    <p className="font-mono text-[12px] text-[var(--text-secondary)]">
                      {activeAttempt.nodeType}@v{activeAttempt.nodeVersion} · {activeAttempt.nodeId}
                    </p>

                    {selectedNodeAttempts.length > 1 ? (
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] text-[var(--text-secondary)]">Attempt</span>
                        <Select
                          value={String(activeAttempt.attempt)}
                          onValueChange={(v) => setSelectedAttemptNum(Number(v))}
                        >
                          <SelectTrigger aria-label="Select node attempt" className="h-7 w-32 text-[12px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {selectedNodeAttempts.map((a) => (
                              <SelectItem key={a.id} value={String(a.attempt)}>
                                Attempt {a.attempt}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ) : null}

                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                      <dt className="text-[var(--text-secondary)]">Attempt</dt>
                      <dd className="font-mono text-[var(--text)]">#{activeAttempt.attempt}</dd>
                      <dt className="text-[var(--text-secondary)]">Duration</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {formatDuration(
                          activeAttempt.durationMs,
                          activeAttempt.startedAt,
                          activeAttempt.finishedAt,
                        )}
                      </dd>
                      {activeAttempt.startedAt ? (
                        <>
                          <dt className="text-[var(--text-secondary)]">Started</dt>
                          <dd className="text-[var(--text)]">
                            {formatTimestamp(activeAttempt.startedAt)}
                          </dd>
                        </>
                      ) : null}
                      {activeAttempt.finishedAt ? (
                        <>
                          <dt className="text-[var(--text-secondary)]">Finished</dt>
                          <dd className="text-[var(--text)]">
                            {formatTimestamp(activeAttempt.finishedAt)}
                          </dd>
                        </>
                      ) : null}
                    </dl>
                  </div>

                  {activeAttempt.skipReason ? (
                    <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                      Skip reason: {activeAttempt.skipReason}
                    </p>
                  ) : null}

                  {activeAttempt.errorMessage ? (
                    <div
                      role="alert"
                      className="flex flex-col gap-1 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] text-[var(--error)]"
                    >
                      {activeAttempt.errorCode ? (
                        <code className="font-mono font-semibold">{activeAttempt.errorCode}</code>
                      ) : null}
                      <span>{activeAttempt.errorMessage}</span>
                    </div>
                  ) : null}

                  {activeExec &&
                  activeAttempt.status === "FAILED" &&
                  (activeExec.status === "FAILED" || activeExec.status === "CANCELLED") ? (
                    <Button asChild size="sm" variant="secondary">
                      <Link
                        to={`/executions/${encodeURIComponent(activeExec.id)}/diagnose?focusNodeId=${encodeURIComponent(activeAttempt.nodeId)}`}
                      >
                        <Stethoscope aria-hidden="true" />
                        <span>Diagnose this node</span>
                      </Link>
                    </Button>
                  ) : null}

                  <JsonViewer
                    label="Input summary"
                    value={activeAttempt.inputSummary}
                    present={activeAttempt.inputSummary !== undefined}
                  />

                  <JsonViewer
                    label="Output"
                    value={activeAttempt.output}
                    present={activeAttempt.output !== undefined}
                    truncated={activeAttempt.outputTruncated}
                  />

                  {activeAttempt.metadata !== null && activeAttempt.metadata !== undefined ? (
                    <JsonViewer label="Metadata" value={activeAttempt.metadata} />
                  ) : null}
                </>
              );
            })()
          )}
        </TabsContent>

        {/* HISTORY TAB */}
        <TabsContent value="history" className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex items-center justify-between gap-2">
            <Select
              value={executionState.statusFilter}
              onValueChange={(v) => executionState.setStatusFilter(v as ExecutionStatus | "ALL")}
            >
              <SelectTrigger aria-label="Filter executions by status" className="h-8 flex-1 text-[12px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                {EXECUTION_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {getExecStatusMeta(s).label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="ghost"
              onClick={executionState.refreshHistory}
              disabled={executionState.historyLoading}
            >
              <RefreshCw
                className={executionState.historyLoading ? "animate-spin" : undefined}
                aria-hidden="true"
              />
            </Button>
          </div>

          {executionState.historyError ? (
            <p role="alert" className="text-[12px] text-[var(--error)]">
              {executionState.historyError}
            </p>
          ) : executionState.history.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-4 text-center">
              <History className="size-4 text-[var(--icon-muted)]" aria-hidden="true" />
              <p className="text-[12px] text-[var(--text-secondary)]">
                {executionState.historyLoading
                  ? "Loading executions..."
                  : "No live executions recorded for this workflow."}
              </p>
            </div>
          ) : (
            <>
              <ul className="flex flex-col gap-1.5">
                {executionState.history.map((item) => {
                  const st = getExecStatusMeta(item.status);
                  const isActive = activeExec?.id === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => void executionState.openExecution(item.id)}
                        className={`flex w-full cursor-pointer flex-col gap-1 rounded-[6px] border px-3 py-2 text-left transition-colors hover:bg-[var(--surface-hover)] ${
                          isActive
                            ? "border-[var(--accent)] bg-[var(--accent-subtle)]"
                            : "border-[var(--border)] bg-[var(--surface)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[12px] font-medium text-[var(--text)]">
                            {formatShortId(item.id)}
                          </span>
                          <StatusBadge tone={st.tone} icon={st.icon} label={st.label} />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
                          <span>
                            {item.triggerType} · {formatRelativeTime(item.startedAt ?? item.queuedAt)}
                          </span>
                          <span className="font-mono">
                            {formatDuration(item.durationMs, item.startedAt, item.finishedAt)}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {executionState.historyHasMore ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={executionState.historyLoadingMore}
                  onClick={() => void executionState.loadMoreHistory()}
                >
                  {executionState.historyLoadingMore ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>Load more</span>
                </Button>
              ) : null}
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* Confirm live execution dialog */}
      <Dialog open={confirmExecuteOpen} onOpenChange={setConfirmExecuteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Execute live workflow?</DialogTitle>
            <DialogDescription>
              This atomically snapshots the current draft into an immutable workflow version and
              enqueues a real production execution on the worker. External HTTP requests and side
              effects will actually run.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmExecuteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setConfirmExecuteOpen(false);
                void executionState.startLiveRun();
              }}
            >
              <Play aria-hidden="true" />
              <span>Run live execution</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm cancellation dialog */}
      <Dialog open={confirmCancelOpen} onOpenChange={setConfirmCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel execution?</DialogTitle>
            <DialogDescription>
              Stops queued/waiting runs immediately, or requests cooperative cancellation at the next
              node boundary for running executions.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmCancelOpen(false)}>
              Keep running
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmCancelOpen(false);
                void executionState.cancelActiveExecution();
              }}
            >
              Cancel execution
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
