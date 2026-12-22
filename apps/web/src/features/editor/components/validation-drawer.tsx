import { AlertTriangle, CheckCircle2, X, XCircle } from "lucide-react";
import { IconButton } from "@/components/ui";
import type { EditorValidationSummary } from "../graph-utils";

export interface ValidationDrawerProps {
  validation: EditorValidationSummary;
  onFocusNode: (nodeId: string) => void;
  onClose: () => void;
}

export function ValidationDrawer({ validation, onFocusNode, onClose }: ValidationDrawerProps) {
  const allIssues = [...validation.errors, ...validation.warnings];

  return (
    <section
      aria-label="Graph validation results"
      className="flex max-h-[180px] flex-col border-t border-[var(--border)] bg-[var(--surface)]"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
        <div className="flex items-center gap-2 text-[12px] leading-[16px] font-medium text-[var(--text)]">
          <span>Validation</span>
          <span className="text-[var(--text-secondary)]">
            ({validation.errors.length} errors, {validation.warnings.length} warnings)
          </span>
        </div>
        <IconButton size="sm" variant="ghost" aria-label="Close validation panel" onClick={onClose}>
          <X className="size-3.5" aria-hidden="true" />
        </IconButton>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1.5">
        {allIssues.length === 0 ? (
          <div className="flex items-center gap-2 px-2 py-2 text-[13px] leading-[20px] text-[var(--success)]">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>Draft graph and node configurations are valid.</span>
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {allIssues.map((issue, index) => {
              const isError = issue.severity === "error";
              const Icon = isError ? XCircle : AlertTriangle;
              const content = (
                <>
                  <Icon
                    className={`mt-0.5 size-3.5 shrink-0 ${
                      isError ? "text-[var(--error)]" : "text-[var(--warning)]"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[12px] leading-[16px] text-[var(--text)]">
                      {issue.message}
                    </span>
                    <span className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                      {issue.code}
                      {issue.nodeId ? ` · ${issue.nodeId}` : ""}
                      {issue.fieldPath ? ` · ${issue.fieldPath}` : ""}
                    </span>
                  </span>
                </>
              );

              return (
                <li key={`${issue.code}-${issue.nodeId ?? ""}-${index}`}>
                  {issue.nodeId ? (
                    <button
                      type="button"
                      onClick={() => onFocusNode(issue.nodeId!)}
                      className="flex w-full cursor-pointer items-start gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-[var(--accent)]"
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="flex items-start gap-2 px-2 py-1.5">{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
