import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorState, LoadingState } from "@/components/feedback";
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
import { getWorkflowStatusPresentation } from "@/features/overview/status-mappers";
import { formatTimestamp } from "@/lib/format";
import type { WorkflowDetail, WorkflowSummary } from "../types";
import { getWorkflowById } from "../workflows-api";

export interface WorkflowDetailsDialogProps {
  workflow: WorkflowSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId?: string;
}

export function WorkflowDetailsDialog({
  workflow,
  open,
  onOpenChange,
  workspaceId,
}: WorkflowDetailsDialogProps) {
  const [detail, setDetail] = useState<WorkflowDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!open || !workflow) {
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    setDetail(null);

    getWorkflowById(workflow.id, { workspaceId, signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setDetail(result);
          setIsLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setError(reason instanceof Error ? reason : new Error("Failed to load workflow details."));
        setIsLoading(false);
      });

    return () => controller.abort();
  }, [open, workflow, workspaceId]);

  if (!workflow) {
    return null;
  }

  const record = detail ?? workflow;
  const status = getWorkflowStatusPresentation(record.status);
  const nodeCount = Array.isArray(detail?.draftGraph?.nodes) ? detail.draftGraph.nodes.length : null;
  const edgeCount = Array.isArray(detail?.draftGraph?.edges) ? detail.draftGraph.edges.length : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(520px,calc(100vw-32px))]">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="truncate">{record.name}</DialogTitle>
            <StatusBadge tone={status.tone} icon={status.icon} label={status.label} />
          </div>
          <DialogDescription>
            {record.description || "No description provided."}
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <LoadingState label="Loading workflow details" className="p-4" />
        ) : error ? (
          <ErrorState
            title="Unable to load full workflow details"
            description={error.message}
            className="p-4"
          />
        ) : (
          <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-4 gap-y-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-4 text-[12px] leading-[18px]">
            <dt className="text-[var(--text-secondary)]">Workflow ID</dt>
            <dd className="break-all font-mono text-[var(--text)]">{record.id}</dd>

            <dt className="text-[var(--text-secondary)]">Schema version</dt>
            <dd className="font-mono text-[var(--text)]">{record.schemaVersion}</dd>

            <dt className="text-[var(--text-secondary)]">Draft revision</dt>
            <dd className="font-mono text-[var(--text)]">r{record.draftRevision}</dd>

            <dt className="text-[var(--text-secondary)]">Latest version</dt>
            <dd className="font-mono text-[var(--text)]">
              {record.latestVersionNumber > 0 ? `v${record.latestVersionNumber}` : "None yet"}
            </dd>

            {nodeCount !== null && edgeCount !== null ? (
              <>
                <dt className="text-[var(--text-secondary)]">Draft graph</dt>
                <dd className="font-mono text-[var(--text)]">
                  {nodeCount} {nodeCount === 1 ? "node" : "nodes"}, {edgeCount}{" "}
                  {edgeCount === 1 ? "edge" : "edges"}
                </dd>
              </>
            ) : null}

            <dt className="text-[var(--text-secondary)]">Created</dt>
            <dd className="text-[var(--text)]">{formatTimestamp(record.createdAt)}</dd>

            <dt className="text-[var(--text-secondary)]">Updated</dt>
            <dd className="text-[var(--text)]">{formatTimestamp(record.updatedAt)}</dd>
          </dl>
        )}

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button asChild variant="secondary">
            <Link to={`/workflows/${encodeURIComponent(workflow.id)}/versions`}>
              Version history
            </Link>
          </Button>
          <Button asChild variant="primary">
            <Link to={`/workflows/${encodeURIComponent(workflow.id)}`}>Open in editor</Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
