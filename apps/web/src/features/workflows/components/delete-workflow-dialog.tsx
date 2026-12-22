import { AlertCircle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import type { WorkflowSummary } from "../types";
import { deleteWorkflow } from "../workflows-api";

export interface DeleteWorkflowDialogProps {
  workflow: WorkflowSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (workflowId: string) => void;
  workspaceId?: string;
}

export function DeleteWorkflowDialog({
  workflow,
  open,
  onOpenChange,
  onDeleted,
  workspaceId,
}: DeleteWorkflowDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!open) {
      setError(null);
      setIsDeleting(false);
    }
  }, [open]);

  if (!workflow) {
    return null;
  }

  const handleConfirm = async () => {
    if (isDeleting) {
      return;
    }
    setError(null);
    setIsDeleting(true);
    try {
      await deleteWorkflow(workflow.id, { workspaceId });
      onOpenChange(false);
      onDeleted(workflow.id);
    } catch (err) {
      if (isUnauthenticatedError(err)) {
        setError("Authentication is required to delete workflows.");
      } else if (isForbiddenError(err)) {
        setError("You do not have permission to delete workflows in this workspace (requires EDITOR role).");
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to delete workflow right now. Please try again.");
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isDeleting && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete workflow</DialogTitle>
          <DialogDescription>
            This soft-deletes <strong className="font-medium text-[var(--text)]">{workflow.name}</strong>{" "}
            and marks it as archived. It will be removed from the active workflow list while
            preserving immutable version history.
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)]"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={isDeleting}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void handleConfirm()} disabled={isDeleting}>
            {isDeleting ? "Deleting..." : "Delete workflow"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
