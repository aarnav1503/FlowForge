import { Eye, History, Pencil, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { Button, IconButton, StatusBadge } from "@/components/ui";
import { getWorkflowStatusPresentation } from "@/features/overview/status-mappers";
import { formatRelativeTime, formatTimestamp } from "@/lib/format";
import type { WorkflowSummary } from "../types";

export interface WorkflowsTableProps {
  workflows: WorkflowSummary[];
  onInspect: (workflow: WorkflowSummary) => void;
  onEdit: (workflow: WorkflowSummary) => void;
  onDelete: (workflow: WorkflowSummary) => void;
}

export function WorkflowsTable({ workflows, onInspect, onEdit, onDelete }: WorkflowsTableProps) {
  return (
    <div className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--bg)]">
              <th
                scope="col"
                className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
              >
                Workflow
              </th>
              <th
                scope="col"
                className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
              >
                Status
              </th>
              <th
                scope="col"
                className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
              >
                Revision
              </th>
              <th
                scope="col"
                className="h-9 px-4 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
              >
                Updated
              </th>
              <th
                scope="col"
                className="h-9 px-4 text-right text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]"
              >
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {workflows.map((workflow) => {
              const status = getWorkflowStatusPresentation(workflow.status);
              const versionLabel =
                workflow.latestVersionNumber > 0
                  ? `v${workflow.latestVersionNumber}`
                  : `Draft r${workflow.draftRevision}`;

              return (
                <tr
                  key={workflow.id}
                  className="h-[var(--table-row-height)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <td className="max-w-[340px] px-4 py-2.5">
                    <div className="flex min-w-0 flex-col">
                      <Link
                        to={`/workflows/${encodeURIComponent(workflow.id)}`}
                        className="w-fit max-w-full truncate text-left text-[13px] leading-[20px] font-medium text-[var(--text)] transition-colors hover:text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                      >
                        {workflow.name}
                      </Link>
                      {workflow.description ? (
                        <span className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                          {workflow.description}
                        </span>
                      ) : null}
                    </div>
                  </td>

                  <td className="px-4 py-2.5">
                    <StatusBadge tone={status.tone} icon={status.icon} label={status.label} />
                  </td>

                  <td className="px-4 py-2.5 font-mono text-[12px] leading-[18px] whitespace-nowrap text-[var(--text-secondary)]">
                    {versionLabel}
                  </td>

                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <time
                      dateTime={workflow.updatedAt}
                      title={formatTimestamp(workflow.updatedAt)}
                      className="text-[12px] leading-[16px] text-[var(--text-secondary)]"
                    >
                      {formatRelativeTime(workflow.updatedAt)}
                    </time>
                  </td>

                  <td className="px-4 py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        asChild
                        size="sm"
                        variant="ghost"
                        className="size-7 px-0"
                        aria-label={`Version history for ${workflow.name}`}
                        title="Version history"
                      >
                        <Link to={`/workflows/${encodeURIComponent(workflow.id)}/versions`}>
                          <History className="size-4" aria-hidden="true" />
                        </Link>
                      </Button>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={`View details for ${workflow.name}`}
                        tooltip="View details"
                        onClick={() => onInspect(workflow)}
                      >
                        <Eye aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={`Edit ${workflow.name}`}
                        tooltip="Edit metadata"
                        onClick={() => onEdit(workflow)}
                      >
                        <Pencil aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={`Delete ${workflow.name}`}
                        tooltip="Delete workflow"
                        className="hover:bg-[var(--error-subtle)] hover:text-[var(--error)]"
                        onClick={() => onDelete(workflow)}
                      >
                        <Trash2 aria-hidden="true" />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
