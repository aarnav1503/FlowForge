import type { WorkflowNode } from "@flowforge/workflow-schema";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FlaskConical,
  History,
  Info,
  Loader2,
  Minus,
  Play,
  RefreshCw,
  Square,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  Input,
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
import { formatDuration, formatRelativeTime, formatShortId, formatTimestamp } from "@/lib/format";
import { isTerminalSimulationStatus, type SimulationNodeResultDto, type SimulationStatus } from "../types";
import type { UseSimulationStateResult } from "../use-simulation-state";
import { JsonViewer } from "./json-viewer";

function getRunStatusPresentation(status: SimulationStatus): {
  tone: StatusTone;
  label: string;
  icon: typeof CheckCircle2;
} {
  switch (status) {
    case "COMPLETED":
      return { tone: "success", label: "Completed", icon: CheckCircle2 };
    case "FAILED":
      return { tone: "error", label: "Failed", icon: XCircle };
    case "CANCELLED":
      return { tone: "neutral", label: "Cancelled", icon: Square };
    case "VALIDATING":
      return { tone: "info", label: "Validating", icon: Loader2 };
    default:
      return { tone: "info", label: "Running", icon: Loader2 };
  }
}

function getNodeStatusPresentation(status: SimulationNodeResultDto["status"]): {
  tone: StatusTone;
  label: string;
  icon: typeof CheckCircle2;
} {
  switch (status) {
    case "COMPLETED":
      return { tone: "success", label: "Simulated", icon: CheckCircle2 };
    case "FAILED":
      return { tone: "error", label: "Failed", icon: XCircle };
    case "SKIPPED":
      return { tone: "neutral", label: "Skipped", icon: Minus };
    case "UNSUPPORTED":
      return { tone: "warning", label: "Unsupported", icon: AlertTriangle };
    case "RUNNING":
      return { tone: "info", label: "Running", icon: Loader2 };
    default:
      return { tone: "neutral", label: "Pending", icon: Clock };
  }
}

export interface SimulationPanelProps {
  simulation: UseSimulationStateResult;
  workflowNodes: WorkflowNode[];
  selectedNodeId: string | null;
  selectedNodeResult: SimulationNodeResultDto | undefined;
  isDirtyDraft: boolean;
  inDrawer?: boolean;
}

export function SimulationPanel({
  simulation,
  workflowNodes,
  selectedNodeId,
  selectedNodeResult,
  isDirtyDraft,
  inDrawer = false,
}: SimulationPanelProps) {
  const [activeTab, setActiveTab] = useState("setup");

  // Auto-switch to Node tab when the user clicks a node on the canvas during a simulation run.
  useEffect(() => {
    if (selectedNodeId && simulation.activeRun) {
      setActiveTab("node");
    }
  }, [selectedNodeId, simulation.activeRun]);

  const httpNodes = workflowNodes.filter((n) => n.type === "http_request");
  const selectedNode = workflowNodes.find((n) => n.id === selectedNodeId) ?? null;
  const activeRun = simulation.activeRun;
  const canRun =
    !simulation.isStarting &&
    simulation.versions.length > 0 &&
    simulation.triggerInputValidation.valid &&
    Object.keys(simulation.fixtureErrors).length === 0;

  return (
    <aside
      aria-label="Simulation panel"
      className="flex h-full min-h-0 flex-col bg-[var(--surface)]"
    >
      <div
        className={`flex items-center justify-between gap-2 border-b border-[var(--border)] p-4 ${inDrawer ? "pr-12" : ""}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-[var(--information-subtle)] text-[var(--information)]">
            <FlaskConical className="size-4" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col">
            <h2 className="ff-text-section-title truncate text-[var(--text)]">Simulation</h2>
            <p className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
              Isolated dry run · no side effects
            </p>
          </div>
        </div>
        {activeRun ? (
          (() => {
            const st = getRunStatusPresentation(activeRun.status);
            return <StatusBadge tone={st.tone} icon={st.icon} label={st.label} />;
          })()
        ) : null}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="setup">Setup</TabsTrigger>
          <TabsTrigger value="node">Node</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        {/* SETUP TAB */}
        <TabsContent value="setup" className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {simulation.runError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)]"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{simulation.runError}</span>
            </div>
          ) : null}

          {/* Immutable version notice */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sim-version-select"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Workflow version
            </label>
            {simulation.versionsLoading ? (
              <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                Loading saved versions...
              </p>
            ) : simulation.versionsError ? (
              <p className="text-[12px] leading-[16px] text-[var(--error)]">
                {simulation.versionsError}
              </p>
            ) : simulation.versions.length === 0 ? (
              <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--warning)]">
                No saved immutable version exists for this workflow yet. Create a version snapshot
                before running a simulation.
              </p>
            ) : (
              <Select
                value={simulation.selectedVersionId ?? ""}
                onValueChange={(value) => simulation.setSelectedVersionId(value || undefined)}
              >
                <SelectTrigger id="sim-version-select">
                  <SelectValue placeholder="Select version" />
                </SelectTrigger>
                <SelectContent>
                  {simulation.versions.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      v{v.versionNumber}
                      {v.isActive ? " (active)" : ""}
                      {v.label ? ` — ${v.label}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <p className="flex items-start gap-1 text-[12px] leading-[16px] text-[var(--text-secondary)]">
              <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
              <span>
                Simulations always run against the selected immutable version snapshot — never
                against unsaved draft edits.
                {isDirtyDraft ? " You currently have unsaved draft changes." : ""}
              </span>
            </p>
          </div>

          {/* Trigger input JSON */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sim-trigger-input"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Trigger input payload (JSON)
            </label>
            <Textarea
              id="sim-trigger-input"
              mono
              rows={5}
              value={simulation.triggerInputText}
              invalid={!simulation.triggerInputValidation.valid}
              onChange={(e) => simulation.setTriggerInputText(e.target.value)}
              placeholder='{"key": "value"}'
            />
            {!simulation.triggerInputValidation.valid ? (
              <p role="alert" className="text-[12px] leading-[16px] text-[var(--error)]">
                {simulation.triggerInputValidation.error}
              </p>
            ) : (
              <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                Supplied as the mock input object to the trigger node.
              </p>
            )}
          </div>

          {/* Optional HTTP mock fixtures */}
          {httpNodes.length > 0 ? (
            <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
              <span className="text-[12px] leading-[16px] font-semibold text-[var(--text)]">
                HTTP mock fixtures
              </span>
              <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                HTTP Request nodes never make real network calls during simulation. Supply explicit
                mock responses here.
              </p>
              {httpNodes.map((node) => {
                const draft = simulation.fixturesByNodeId[node.id] ?? {
                  enabled: false,
                  status: 200,
                  bodyText: "{}",
                };
                const err = simulation.fixtureErrors[node.id];

                return (
                  <div
                    key={node.id}
                    className="flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5"
                  >
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[var(--text)]">
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) =>
                          simulation.updateFixtureDraft(node.id, { enabled: e.target.checked })
                        }
                        className="size-3.5 accent-[var(--accent)]"
                      />
                      <span className="truncate">{node.label || node.id}</span>
                      <code className="ml-auto font-mono text-[12px] font-normal text-[var(--text-secondary)]">
                        {node.id}
                      </code>
                    </label>
                    {draft.enabled ? (
                      <>
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] text-[var(--text-secondary)]">Status</span>
                          <Input
                            type="number"
                            mono
                            min={100}
                            max={599}
                            aria-label={`Mock status for ${node.id}`}
                            className="h-7 w-24"
                            value={draft.status}
                            onChange={(e) =>
                              simulation.updateFixtureDraft(node.id, {
                                status: Number(e.target.value),
                              })
                            }
                          />
                        </div>
                        <Textarea
                          mono
                          rows={3}
                          aria-label={`Mock body for ${node.id}`}
                          value={draft.bodyText}
                          onChange={(e) =>
                            simulation.updateFixtureDraft(node.id, { bodyText: e.target.value })
                          }
                        />
                        {err ? (
                          <p role="alert" className="text-[12px] text-[var(--error)]">
                            {err}
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Simulation options */}
          <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
            <span className="text-[12px] leading-[16px] font-semibold text-[var(--text)]">
              Options
            </span>
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text)]">
              <input
                type="checkbox"
                checked={simulation.options.failFast}
                onChange={(e) => simulation.setOptions({ failFast: e.target.checked })}
                className="size-3.5 accent-[var(--accent)]"
              />
              <span>Stop immediately on first node failure (failFast)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text)]">
              <input
                type="checkbox"
                checked={simulation.options.strictExpressions}
                onChange={(e) => simulation.setOptions({ strictExpressions: e.target.checked })}
                className="size-3.5 accent-[var(--accent)]"
              />
              <span>Fail on unresolved template references (strictExpressions)</span>
            </label>
          </div>

          {/* Primary action */}
          <div className="flex items-center gap-2 pt-1">
            <Button
              variant="primary"
              className="flex-1"
              disabled={!canRun}
              onClick={() => void simulation.runSimulation()}
            >
              {simulation.isStarting ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden="true" />
                  <span>Simulating...</span>
                </>
              ) : (
                <>
                  <Play aria-hidden="true" />
                  <span>Run simulation</span>
                </>
              )}
            </Button>

            {activeRun && !isTerminalSimulationStatus(activeRun.status) ? (
              <Button variant="secondary" onClick={() => void simulation.cancelActiveRun()}>
                <Square aria-hidden="true" />
                <span>Cancel</span>
              </Button>
            ) : null}
          </div>

          {/* Active run summary */}
          {activeRun ? (
            <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--information-border)] bg-[var(--information-subtle)] p-3 text-[12px] leading-[18px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--information)]">Simulation result</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {formatShortId(activeRun.id)}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <dt className="text-[var(--text-secondary)]">Duration</dt>
                <dd className="font-mono text-[var(--text)]">
                  {formatDuration(activeRun.durationMs, activeRun.startedAt, activeRun.finishedAt)}
                </dd>
                <dt className="text-[var(--text-secondary)]">Completed</dt>
                <dd className="font-mono text-[var(--success)]">{activeRun.completedNodes}</dd>
                <dt className="text-[var(--text-secondary)]">Failed</dt>
                <dd className="font-mono text-[var(--error)]">{activeRun.failedNodes}</dd>
                <dt className="text-[var(--text-secondary)]">Skipped</dt>
                <dd className="font-mono text-[var(--text-secondary)]">{activeRun.skippedNodes}</dd>
              </dl>
              {activeRun.errorMessage ? (
                <p className="text-[var(--error)]">{activeRun.errorMessage}</p>
              ) : null}
            </div>
          ) : null}
        </TabsContent>

        {/* NODE RESULT TAB */}
        <TabsContent value="node" className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {!selectedNode ? (
            <p className="py-6 text-center text-[13px] leading-[20px] text-[var(--text-secondary)]">
              Select a node on the canvas to inspect its simulation result.
            </p>
          ) : !selectedNodeResult ? (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] font-medium text-[var(--text)]">
                {selectedNode.label || selectedNode.type}
              </p>
              <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {activeRun
                  ? "No simulation record was returned for this node in the active run."
                  : "Run a simulation to inspect node-level input, output, and branch decisions."}
              </p>
            </div>
          ) : (
            (() => {
              const st = getNodeStatusPresentation(selectedNodeResult.status);
              return (
                <>
                  <div className="flex flex-col gap-2 border-b border-[var(--border)] pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold text-[var(--text)]">
                        {selectedNode.label || selectedNodeResult.nodeType}
                      </span>
                      <StatusBadge tone={st.tone} icon={st.icon} label={st.label} />
                    </div>
                    <p className="font-mono text-[12px] text-[var(--text-secondary)]">
                      {selectedNodeResult.nodeType}@v{selectedNodeResult.nodeVersion} ·{" "}
                      {selectedNodeResult.nodeId}
                    </p>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                      <dt className="text-[var(--text-secondary)]">Duration</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {formatDuration(
                          selectedNodeResult.durationMs,
                          selectedNodeResult.startedAt,
                          selectedNodeResult.finishedAt,
                        )}
                      </dd>
                      <dt className="text-[var(--text-secondary)]">Started</dt>
                      <dd className="text-[var(--text)]">
                        {formatTimestamp(selectedNodeResult.startedAt)}
                      </dd>
                      {selectedNodeResult.selectedBranch ? (
                        <>
                          <dt className="text-[var(--text-secondary)]">Branch</dt>
                          <dd className="font-mono text-[var(--information)]">
                            {selectedNodeResult.selectedBranch}
                          </dd>
                        </>
                      ) : null}
                      {selectedNodeResult.simulatedDelayMs !== null ? (
                        <>
                          <dt className="text-[var(--text-secondary)]">Simulated delay</dt>
                          <dd className="font-mono text-[var(--text)]">
                            {selectedNodeResult.simulatedDelayMs.toLocaleString()} ms (fast-forwarded)
                          </dd>
                        </>
                      ) : null}
                      {selectedNodeResult.mocked ? (
                        <>
                          <dt className="text-[var(--text-secondary)]">Response</dt>
                          <dd>
                            <StatusBadge tone="info" label="Mocked" />
                          </dd>
                        </>
                      ) : null}
                    </dl>
                  </div>

                  {selectedNodeResult.skipReason ? (
                    <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                      Skip reason: {selectedNodeResult.skipReason}
                    </p>
                  ) : null}

                  {selectedNodeResult.errorMessage ? (
                    <div
                      role="alert"
                      className="flex flex-col gap-1 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] text-[var(--error)]"
                    >
                      {selectedNodeResult.errorCode ? (
                        <code className="font-mono font-semibold">
                          {selectedNodeResult.errorCode}
                        </code>
                      ) : null}
                      <span>{selectedNodeResult.errorMessage}</span>
                    </div>
                  ) : null}

                  <JsonViewer
                    label="Input references"
                    value={selectedNodeResult.inputRefs}
                    present={selectedNodeResult.inputRefs !== null}
                  />

                  <JsonViewer
                    label="Simulated output"
                    value={selectedNodeResult.output}
                    present={selectedNodeResult.output !== undefined}
                    truncated={selectedNodeResult.outputTruncated}
                  />

                  {selectedNodeResult.metadata ? (
                    <JsonViewer label="Metadata" value={selectedNodeResult.metadata} />
                  ) : null}
                </>
              );
            })()
          )}
        </TabsContent>

        {/* HISTORY TAB */}
        <TabsContent value="history" className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">
              Previous simulations
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={simulation.refreshHistory}
              disabled={simulation.historyLoading}
            >
              <RefreshCw
                className={simulation.historyLoading ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </div>

          {simulation.historyError ? (
            <p className="text-[12px] text-[var(--error)]">{simulation.historyError}</p>
          ) : simulation.history.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-4 text-center">
              <History className="size-4 text-[var(--icon-muted)]" aria-hidden="true" />
              <p className="text-[12px] text-[var(--text-secondary)]">
                No previous simulations recorded for this workflow.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {simulation.history.map((item) => {
                const st = getRunStatusPresentation(item.status);
                const isActive = activeRun?.id === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void simulation.openHistoricalRun(item.id)}
                      className={`flex w-full cursor-pointer flex-col gap-1 rounded-[6px] border px-3 py-2 text-left transition-colors hover:bg-[var(--surface-hover)] ${
                        isActive
                          ? "border-[var(--information)] bg-[var(--information-subtle)]"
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
                        <span>{formatRelativeTime(item.startedAt)}</span>
                        <span className="font-mono">
                          {formatDuration(item.durationMs, item.startedAt, item.finishedAt)}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </aside>
  );
}
