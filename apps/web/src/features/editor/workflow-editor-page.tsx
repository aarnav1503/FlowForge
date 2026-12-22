import { Activity, AlertCircle, ArrowLeft, FlaskConical, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback";
import { useAppShell } from "@/components/layout";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  StatusBadge,
} from "@/components/ui";
import {
  ExecutionLogsDrawer,
  RunsPanel,
  buildExecutionTraceOverlay,
  useExecutionState,
} from "@/features/executions";
import {
  SimulationLogsDrawer,
  SimulationPanel,
  buildSimulationTraceOverlay,
  useSimulationState,
  type EditorMode,
} from "@/features/simulation";
import { useSidebarState } from "@/hooks/use-sidebar-state";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import type { WorkflowDetail } from "@/features/workflows/types";
import { getWorkflowById } from "@/features/workflows/workflows-api";
import { EditorCanvas } from "./components/editor-canvas";
import { EditorInspector } from "./components/editor-inspector";
import { EditorToolbar } from "./components/editor-toolbar";
import { NodePickerDialog } from "./components/node-picker-dialog";
import { ValidationDrawer } from "./components/validation-drawer";
import { isValidUuid, parseDraftGraph } from "./graph-utils";
import { useEditorState } from "./use-editor-state";

interface LoadedEditorProps {
  workflow: WorkflowDetail;
  onReloadFromServer: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function parseInitialMode(raw: string | null): EditorMode {
  if (raw === "simulate" || raw === "runs") {
    return raw;
  }
  return "design";
}

function LoadedWorkflowEditor({ workflow, onReloadFromServer }: LoadedEditorProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { mobileMenuTrigger } = useAppShell();
  const { isCompactViewport } = useSidebarState();
  const useDrawerInspector = isCompactViewport;

  const editor = useEditorState({
    workflowId: workflow.id,
    initialGraph: parseDraftGraph(workflow.draftGraph),
    initialRevision: workflow.draftRevision,
  });

  const initialExecutionId = searchParams.get("executionId") ?? undefined;
  const [mode, setMode] = useState<EditorMode>(() =>
    initialExecutionId ? "runs" : parseInitialMode(searchParams.get("mode")),
  );
  const simulation = useSimulationState(workflow.id, mode === "simulate");
  const executionState = useExecutionState({
    workflowId: workflow.id,
    enabled: mode === "runs",
    initialExecutionId,
  });

  const [nodePickerOpen, setNodePickerOpen] = useState(false);
  const [validationOpen, setValidationOpen] = useState(false);
  const [simLogsOpen, setSimLogsOpen] = useState(false);
  const [execLogsOpen, setExecLogsOpen] = useState(false);
  const [inspectorDrawerOpen, setInspectorDrawerOpen] = useState(false);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);

  useEffect(() => {
    document.title = `FlowForge — ${workflow.name}`;
  }, [workflow.name]);

  const simulationTrace = useMemo(
    () =>
      mode === "simulate"
        ? buildSimulationTraceOverlay(simulation.activeRun, editor.graph.edges)
        : null,
    [editor.graph.edges, mode, simulation.activeRun],
  );

  const executionTrace = useMemo(
    () =>
      mode === "runs"
        ? buildExecutionTraceOverlay(executionState.activeExecution, editor.graph.edges)
        : null,
    [editor.graph.edges, executionState.activeExecution, mode],
  );

  const handleBack = useCallback(() => {
    if (editor.isDirty) {
      setLeaveDialogOpen(true);
    } else {
      navigate("/workflows");
    }
  }, [editor.isDirty, navigate]);

  const handleInsertNode = useCallback(
    (type: string, version: number) => {
      if (mode !== "design") return;
      const count = editor.graph.nodes.length;
      const x = 160 + (count % 3) * 80;
      const y = 80 + count * 110;
      editor.addNode(type, version, { x, y });
      if (useDrawerInspector) {
        setInspectorDrawerOpen(true);
      }
    },
    [editor, mode, useDrawerInspector],
  );

  // Keyboard shortcuts (graph mutations disabled outside Design mode).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (nodePickerOpen || leaveDialogOpen) {
        return;
      }

      const mod = event.metaKey || event.ctrlKey;

      if (mod && event.key.toLowerCase() === "s") {
        if (mode === "design") {
          event.preventDefault();
          void editor.saveNow();
        }
        return;
      }

      if (isEditableElement(event.target)) {
        return;
      }

      if (mode === "design" && mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) editor.redo();
        else editor.undo();
        return;
      }

      if (mode === "design" && (event.key === "Delete" || event.key === "Backspace")) {
        if (editor.selectedNodeId || editor.selectedEdgeId) {
          event.preventDefault();
          editor.deleteSelected();
        }
        return;
      }

      if (event.key === "Escape") {
        editor.clearSelection();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editor, leaveDialogOpen, mode, nodePickerOpen]);

  const selectedIssues = editor.selectedNodeId
    ? (editor.validation.issuesByNodeId.get(editor.selectedNodeId) ?? [])
    : [];
  const selectedIsUnknown = editor.selectedNodeId
    ? editor.validation.unknownNodeIds.has(editor.selectedNodeId)
    : false;
  const selectedSimResult = editor.selectedNodeId
    ? simulationTrace?.nodeResultsById.get(editor.selectedNodeId)
    : undefined;
  const selectedExecAttempts = editor.selectedNodeId
    ? (executionTrace?.attemptsByNodeId.get(editor.selectedNodeId) ?? [])
    : [];

  const sidePanel =
    mode === "simulate" ? (
      <SimulationPanel
        simulation={simulation}
        workflowNodes={editor.graph.nodes}
        selectedNodeId={editor.selectedNodeId}
        selectedNodeResult={selectedSimResult}
        isDirtyDraft={editor.isDirty}
        inDrawer={useDrawerInspector}
      />
    ) : mode === "runs" ? (
      <RunsPanel
        executionState={executionState}
        workflowNodes={editor.graph.nodes}
        selectedNodeId={editor.selectedNodeId}
        selectedNodeAttempts={selectedExecAttempts}
        hasExplicitEdgeHandles={executionTrace?.hasExplicitEdgeHandles ?? false}
        inDrawer={useDrawerInspector}
      />
    ) : (
      <EditorInspector
        workflowId={workflow.id}
        node={editor.selectedNode}
        issues={selectedIssues}
        isUnknown={selectedIsUnknown}
        onUpdateMeta={editor.updateNodeMeta}
        onUpdateConfig={editor.updateNodeConfig}
        onUpdateExecutionPolicy={editor.updateNodeExecutionPolicy}
        onDeleteNode={editor.deleteNode}
        onOpenNodePicker={() => setNodePickerOpen(true)}
      />
    );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <EditorToolbar
        workflowId={workflow.id}
        workflowName={workflow.name}
        revision={editor.revision}
        mode={mode}
        onModeChange={(nextMode) => {
          setMode(nextMode);
          if (nextMode !== "design") {
            setValidationOpen(false);
          }
        }}
        saveState={editor.saveState}
        canUndo={editor.canUndo}
        canRedo={editor.canRedo}
        validation={editor.validation}
        validationOpen={validationOpen}
        simLogsOpen={simLogsOpen}
        simTraceCount={simulation.activeRun?.traceEvents.length ?? 0}
        execLogsOpen={execLogsOpen}
        execLogCount={executionState.logs.length}
        inspectorOpen={inspectorDrawerOpen}
        showInspectorToggle={useDrawerInspector}
        mobileMenuTrigger={mobileMenuTrigger}
        onBack={handleBack}
        onUndo={editor.undo}
        onRedo={editor.redo}
        onSave={() => void editor.saveNow()}
        onAddNode={() => setNodePickerOpen(true)}
        onToggleValidation={() => setValidationOpen((open) => !open)}
        onToggleSimLogs={() => setSimLogsOpen((open) => !open)}
        onToggleExecLogs={() => setExecLogsOpen((open) => !open)}
        onToggleInspector={() => setInspectorDrawerOpen((open) => !open)}
      />

      {/* Persistent Simulation safety notice */}
      {mode === "simulate" ? (
        <div
          role="note"
          className="flex items-center gap-2 border-b border-[var(--information-border)] bg-[var(--information-subtle)] px-4 py-1.5 text-[12px] leading-[16px] font-medium text-[var(--information)]"
        >
          <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Simulation — no real external actions are performed.</span>
        </div>
      ) : null}

      {/* Persistent Live Execution notice (distinct from Simulation dry-run banner) */}
      {mode === "runs" ? (
        <div
          role="note"
          className="flex items-center gap-2 border-b border-[var(--success-border)] bg-[var(--success-subtle)] px-4 py-1.5 text-[12px] leading-[16px] font-medium text-[var(--success)]"
        >
          <Activity className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Live execution — showing real workflow execution data.</span>
        </div>
      ) : null}

      {/* Save error / Conflict banner (Design mode) */}
      {mode === "design" && (editor.saveState === "error" || editor.saveState === "conflict") ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--error-border)] bg-[var(--error-subtle)] px-4 py-2 text-[12px] leading-[16px] text-[var(--error)]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{editor.saveError ?? "Unable to save changes."}</span>
          </div>
          {editor.saveState === "conflict" ? (
            <Button size="sm" variant="secondary" onClick={onReloadFromServer}>
              <RefreshCw aria-hidden="true" />
              <span>Reload latest</span>
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void editor.saveNow()}>
              Retry save
            </Button>
          )}
        </div>
      ) : null}

      {/* Main editor workspace (same ReactFlow canvas stays mounted -> zoom/pan preserved across modes!) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <EditorCanvas
            graph={editor.graph}
            mode={mode}
            simulationTrace={simulationTrace}
            executionTrace={executionTrace}
            validation={editor.validation}
            selectedNodeId={editor.selectedNodeId}
            selectedEdgeId={editor.selectedEdgeId}
            connectionError={editor.connectionError}
            onClearConnectionError={editor.clearConnectionError}
            onSelectNode={(id) => {
              editor.selectNode(id);
              if (useDrawerInspector && id) {
                setInspectorDrawerOpen(true);
              }
            }}
            onSelectEdge={editor.selectEdge}
            onClearSelection={editor.clearSelection}
            onMoveNodes={editor.moveNodes}
            onConnect={editor.connectNodes}
            onOpenNodePicker={() => setNodePickerOpen(true)}
            hideMiniMap={(mode === "simulate" && simLogsOpen) || (mode === "runs" && execLogsOpen)}
          />

          {mode === "design" && validationOpen ? (
            <ValidationDrawer
              validation={editor.validation}
              onFocusNode={(nodeId) => {
                editor.selectNode(nodeId);
                if (useDrawerInspector) setInspectorDrawerOpen(true);
              }}
              onClose={() => setValidationOpen(false)}
            />
          ) : null}

          {mode === "simulate" && simLogsOpen ? (
            <SimulationLogsDrawer
              events={simulation.activeRun?.traceEvents ?? []}
              onFocusNode={(nodeId) => {
                editor.selectNode(nodeId);
                if (useDrawerInspector) setInspectorDrawerOpen(true);
              }}
              onClose={() => setSimLogsOpen(false)}
            />
          ) : null}

          {mode === "runs" && execLogsOpen ? (
            <ExecutionLogsDrawer
              logs={executionState.logs}
              hasMore={executionState.logsHasMore}
              isLoading={executionState.logsLoading}
              error={executionState.logsError}
              levelFilter={executionState.logLevelFilter}
              onLevelFilterChange={executionState.setLogLevelFilter}
              nodeFilter={executionState.logNodeFilter}
              onNodeFilterChange={executionState.setLogNodeFilter}
              availableNodeIds={editor.graph.nodes.map((n) => n.id)}
              onLoadMore={() => void executionState.loadMoreLogs()}
              onRefresh={() => void executionState.refreshLogs()}
              onFocusNode={(nodeId) => {
                editor.selectNode(nodeId);
                if (useDrawerInspector) setInspectorDrawerOpen(true);
              }}
              onClose={() => setExecLogsOpen(false)}
            />
          ) : null}
        </div>

        {/* Desktop persistent right panel */}
        {!useDrawerInspector ? (
          <div className="h-full w-[var(--inspector-width)] shrink-0 border-l border-[var(--border)]">
            {sidePanel}
          </div>
        ) : null}
      </div>

      {/* Tablet / mobile drawer */}
      {useDrawerInspector ? (
        <Dialog open={inspectorDrawerOpen} onOpenChange={setInspectorDrawerOpen}>
          <DialogContent
            showClose={true}
            className="top-0 right-0 left-auto h-dvh max-h-dvh w-[min(360px,calc(100vw-24px))] translate-x-0 translate-y-0 gap-0 rounded-none border-y-0 border-r-0 p-0"
          >
            <DialogTitle className="sr-only">
              {mode === "simulate"
                ? "Simulation panel"
                : mode === "runs"
                  ? "Live runs panel"
                  : "Node inspector"}
            </DialogTitle>
            {sidePanel}
          </DialogContent>
        </Dialog>
      ) : null}

      <NodePickerDialog
        open={nodePickerOpen}
        onOpenChange={setNodePickerOpen}
        onSelectNode={handleInsertNode}
      />

      {/* Unsaved changes leave confirmation */}
      <Dialog open={leaveDialogOpen} onOpenChange={setLeaveDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription>
              You have unsaved draft changes in this workflow. Save before returning to Workflows,
              or discard your edits.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLeaveDialogOpen(false)}>
              Keep editing
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setLeaveDialogOpen(false);
                navigate("/workflows");
              }}
            >
              Discard & leave
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                const ok = await editor.saveNow();
                if (ok) {
                  setLeaveDialogOpen(false);
                  navigate("/workflows");
                }
              }}
            >
              Save & leave
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function WorkflowEditorPage() {
  const { workflowId } = useParams<{ workflowId: string }>();
  const [workflow, setWorkflow] = useState<WorkflowDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const validId = isValidUuid(workflowId);

  useEffect(() => {
    if (!validId) {
      setIsLoading(false);
      setWorkflow(null);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    getWorkflowById(workflowId, { signal: controller.signal })
      .then((detail) => {
        if (!controller.signal.aborted) {
          setWorkflow(detail);
          setIsLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason : new Error("Failed to load workflow."));
        setIsLoading(false);
      });

    return () => controller.abort();
  }, [reloadTick, validId, workflowId]);

  if (!validId) {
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

  if (isLoading) {
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
        <div className="w-full max-w-[420px]">
          <LoadingState label="Loading workflow editor" description="Fetching draft graph..." />
        </div>
      </main>
    );
  }

  if (error) {
    if (isUnauthenticatedError(error)) {
      return (
        <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
          <div className="w-full max-w-[480px]">
            <EmptyState
              icon={Lock}
              title="Authentication required"
              description="Sign in is required to open and edit this workflow. No sample graph is shown when unauthenticated."
              meta={<StatusBadge tone="warning" label="Not signed in" />}
              action={
                <>
                  <Button variant="primary" onClick={() => setReloadTick((t) => t + 1)}>
                    <RefreshCw aria-hidden="true" />
                    <span>Retry</span>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link to="/workflows">Back to Workflows</Link>
                  </Button>
                </>
              }
            />
          </div>
        </main>
      );
    }

    if (isForbiddenError(error)) {
      return (
        <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
          <div className="w-full max-w-[480px]">
            <ErrorState
              title="Access denied"
              description={error.message || "You do not have permission to view this workflow."}
              action={
                <Button asChild variant="secondary">
                  <Link to="/workflows">
                    <ShieldAlert aria-hidden="true" />
                    <span>Back to Workflows</span>
                  </Link>
                </Button>
              }
            />
          </div>
        </main>
      );
    }

    const isNotFound = error instanceof ApiError && error.status === 404;
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--bg)] p-6">
        <div className="w-full max-w-[480px]">
          <ErrorState
            title={isNotFound ? "Workflow not found" : "Unable to load workflow"}
            description={error.message}
            action={
              <>
                {!isNotFound ? (
                  <Button variant="primary" onClick={() => setReloadTick((t) => t + 1)}>
                    Retry
                  </Button>
                ) : null}
                <Button asChild variant="secondary">
                  <Link to="/workflows">Back to Workflows</Link>
                </Button>
              </>
            }
          />
        </div>
      </main>
    );
  }

  if (!workflow) {
    return null;
  }

  return (
    <LoadedWorkflowEditor
      key={`${workflow.id}-${reloadTick}`}
      workflow={workflow}
      onReloadFromServer={() => setReloadTick((t) => t + 1)}
    />
  );
}
