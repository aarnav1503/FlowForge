import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  History,
  PanelRight,
  Plus,
  Redo2,
  Save,
  ScrollText,
  Undo2,
  XCircle,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Button, IconButton, StatusBadge } from "@/components/ui";
import type { EditorMode } from "@/features/simulation";
import { cn } from "@/lib/utils";
import type { EditorValidationSummary } from "../graph-utils";
import type { EditorSaveState } from "../use-editor-state";

export interface EditorToolbarProps {
  workflowId: string;
  workflowName: string;
  revision: number;
  mode: EditorMode;
  onModeChange: (mode: EditorMode) => void;
  saveState: EditorSaveState;
  canUndo: boolean;
  canRedo: boolean;
  validation: EditorValidationSummary;
  validationOpen: boolean;
  simLogsOpen: boolean;
  simTraceCount: number;
  execLogsOpen: boolean;
  execLogCount: number;
  inspectorOpen: boolean;
  showInspectorToggle: boolean;
  mobileMenuTrigger?: React.ReactNode;
  onBack: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onAddNode: () => void;
  onToggleValidation: () => void;
  onToggleSimLogs: () => void;
  onToggleExecLogs: () => void;
  onToggleInspector: () => void;
}

const MODES: Array<{ value: EditorMode; label: string }> = [
  { value: "design", label: "Design" },
  { value: "simulate", label: "Simulate" },
  { value: "runs", label: "Runs" },
];

function renderSaveBadge(saveState: EditorSaveState) {
  switch (saveState) {
    case "saving":
      return <StatusBadge tone="info" label="Saving..." />;
    case "unsaved":
      return <StatusBadge tone="warning" label="Unsaved changes" />;
    case "error":
      return <StatusBadge tone="error" label="Save failed" />;
    case "conflict":
      return <StatusBadge tone="error" label="Conflict" />;
    default:
      return <StatusBadge tone="success" label="Saved" />;
  }
}

export function EditorToolbar({
  workflowId,
  workflowName,
  revision,
  mode,
  onModeChange,
  saveState,
  canUndo,
  canRedo,
  validation,
  validationOpen,
  simLogsOpen,
  simTraceCount,
  execLogsOpen,
  execLogCount,
  inspectorOpen,
  showInspectorToggle,
  mobileMenuTrigger,
  onBack,
  onUndo,
  onRedo,
  onSave,
  onAddNode,
  onToggleValidation,
  onToggleSimLogs,
  onToggleExecLogs,
  onToggleInspector,
}: EditorToolbarProps) {
  const hasErrors = validation.errors.length > 0;
  const hasWarnings = !hasErrors && validation.warnings.length > 0;

  return (
    <header className="flex h-[var(--header-height)] shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        {mobileMenuTrigger}
        <IconButton
          variant="ghost"
          size="default"
          aria-label="Back to workflows"
          tooltip="Back to workflows"
          tooltipSide="bottom"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
        </IconButton>

        <div className="flex min-w-0 items-center gap-2">
          <h1 className="ff-text-page-title truncate text-[var(--text)] max-[900px]:text-[16px] max-[900px]:leading-[24px]">
            {workflowName}
          </h1>
          <span className="hidden rounded-[4px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[12px] leading-[16px] text-[var(--text-secondary)] lg:inline">
            r{revision}
          </span>
          {mode === "design" ? (
            <div className="hidden xl:block">{renderSaveBadge(saveState)}</div>
          ) : null}
        </div>
      </div>

      {/* Mode segmented switch */}
      <div
        role="group"
        aria-label="Editor mode"
        className="flex shrink-0 items-center rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-0.5"
      >
        {MODES.map((item) => {
          const active = mode === item.value;
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              onClick={() => onModeChange(item.value)}
              className={cn(
                "h-7 cursor-pointer rounded-[6px] px-2.5 text-[12px] leading-[16px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] sm:px-3",
                active
                  ? "bg-[var(--surface)] font-medium text-[var(--text)] shadow-[var(--shadow-control)]"
                  : "font-normal text-[var(--text-secondary)] hover:text-[var(--text)]",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {mode === "design" ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={onToggleValidation}
              aria-expanded={validationOpen}
              className="hidden xl:inline-flex"
            >
              {hasErrors ? (
                <>
                  <XCircle className="size-3.5 text-[var(--error)]" aria-hidden="true" />
                  <span className="text-[var(--error)]">
                    {validation.errors.length} error{validation.errors.length === 1 ? "" : "s"}
                  </span>
                </>
              ) : hasWarnings ? (
                <>
                  <AlertTriangle className="size-3.5 text-[var(--warning)]" aria-hidden="true" />
                  <span className="text-[var(--warning)]">
                    {validation.warnings.length} warning{validation.warnings.length === 1 ? "" : "s"}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="size-3.5 text-[var(--success)]" aria-hidden="true" />
                  <span className="text-[var(--success)]">Valid</span>
                </>
              )}
            </Button>

            <div className="hidden items-center gap-0.5 md:flex">
              <IconButton
                variant="ghost"
                size="default"
                aria-label="Undo"
                tooltip="Undo (Ctrl/Cmd+Z)"
                tooltipSide="bottom"
                disabled={!canUndo}
                onClick={onUndo}
              >
                <Undo2 aria-hidden="true" />
              </IconButton>
              <IconButton
                variant="ghost"
                size="default"
                aria-label="Redo"
                tooltip="Redo (Ctrl/Cmd+Shift+Z)"
                tooltipSide="bottom"
                disabled={!canRedo}
                onClick={onRedo}
              >
                <Redo2 aria-hidden="true" />
              </IconButton>
            </div>

            <Button variant="secondary" size="sm" onClick={onAddNode} className="hidden sm:inline-flex">
              <Plus aria-hidden="true" />
              <span>Add node</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={onSave}
              disabled={saveState === "saving" || saveState === "saved" || saveState === "conflict"}
            >
              <Save aria-hidden="true" />
              <span className="hidden sm:inline">{saveState === "saving" ? "Saving" : "Save"}</span>
            </Button>
          </>
        ) : mode === "simulate" ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onToggleSimLogs}
            aria-expanded={simLogsOpen}
          >
            <ScrollText aria-hidden="true" />
            <span className="hidden sm:inline">
              Trace{simTraceCount > 0 ? ` (${simTraceCount})` : ""}
            </span>
          </Button>
        ) : mode === "runs" ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onToggleExecLogs}
            aria-expanded={execLogsOpen}
          >
            <ScrollText aria-hidden="true" />
            <span className="hidden sm:inline">
              Logs{execLogCount > 0 ? ` (${execLogCount})` : ""}
            </span>
          </Button>
        ) : null}

        <Button
          asChild
          variant="ghost"
          size="sm"
          className="size-8 px-0"
          aria-label="Version history"
          title="Version history"
        >
          <Link to={`/workflows/${encodeURIComponent(workflowId)}/versions`}>
            <History aria-hidden="true" />
          </Link>
        </Button>

        {showInspectorToggle ? (
          <IconButton
            variant="secondary"
            size="default"
            aria-label={inspectorOpen ? "Close panel" : "Open panel"}
            aria-expanded={inspectorOpen}
            tooltip="Toggle panel"
            tooltipSide="bottom"
            onClick={onToggleInspector}
          >
            <PanelRight aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </header>
  );
}
