import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  PanelRight,
  Plus,
  Redo2,
  Save,
  Undo2,
  XCircle,
} from "lucide-react";
import { Button, IconButton, StatusBadge } from "@/components/ui";
import type { EditorValidationSummary } from "../graph-utils";
import type { EditorSaveState } from "../use-editor-state";

export interface EditorToolbarProps {
  workflowName: string;
  revision: number;
  saveState: EditorSaveState;
  canUndo: boolean;
  canRedo: boolean;
  validation: EditorValidationSummary;
  validationOpen: boolean;
  inspectorOpen: boolean;
  showInspectorToggle: boolean;
  mobileMenuTrigger?: React.ReactNode;
  onBack: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onAddNode: () => void;
  onToggleValidation: () => void;
  onToggleInspector: () => void;
}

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
  workflowName,
  revision,
  saveState,
  canUndo,
  canRedo,
  validation,
  validationOpen,
  inspectorOpen,
  showInspectorToggle,
  mobileMenuTrigger,
  onBack,
  onUndo,
  onRedo,
  onSave,
  onAddNode,
  onToggleValidation,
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
          <span className="hidden rounded-[4px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[12px] leading-[16px] text-[var(--text-secondary)] md:inline">
            r{revision}
          </span>
          <div className="hidden sm:block">{renderSaveBadge(saveState)}</div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/* Validation toggle */}
        <Button
          variant="ghost"
          size="sm"
          onClick={onToggleValidation}
          aria-expanded={validationOpen}
          className="hidden md:inline-flex"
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

        {/* Undo / Redo */}
        <div className="hidden items-center gap-0.5 sm:flex">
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

        <Button variant="secondary" size="sm" onClick={onAddNode}>
          <Plus aria-hidden="true" />
          <span className="hidden sm:inline">Add node</span>
        </Button>

        <Button
          variant="primary"
          size="sm"
          onClick={onSave}
          disabled={saveState === "saving" || saveState === "saved" || saveState === "conflict"}
        >
          <Save aria-hidden="true" />
          <span>{saveState === "saving" ? "Saving" : "Save"}</span>
        </Button>

        {showInspectorToggle ? (
          <IconButton
            variant="secondary"
            size="default"
            aria-label={inspectorOpen ? "Close inspector" : "Open inspector"}
            aria-expanded={inspectorOpen}
            tooltip="Toggle inspector"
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
