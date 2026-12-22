import { AlertCircle } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/components/ui";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import type { EditableWorkflowStatus, WorkflowDetail, WorkflowSummary } from "../types";
import { updateWorkflow } from "../workflows-api";

export interface EditWorkflowDialogProps {
  workflow: WorkflowSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (workflow: WorkflowDetail) => void;
  onConflictReload: () => void;
  workspaceId?: string;
}

export function EditWorkflowDialog({
  workflow,
  open,
  onOpenChange,
  onUpdated,
  onConflictReload,
  workspaceId,
}: EditWorkflowDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<EditableWorkflowStatus | "KEEP_ACTIVE">("DRAFT");
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (open && workflow) {
      setName(workflow.name);
      setDescription(workflow.description ?? "");
      setStatus(workflow.status === "ACTIVE" ? "KEEP_ACTIVE" : workflow.status);
      setNameError(null);
      setSubmitError(null);
      setIsConflict(false);
      setIsSubmitting(false);
    }
  }, [open, workflow]);

  if (!workflow) {
    return null;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const trimmedName = name.trim();
    const trimmedDescription = description.trim();

    if (!trimmedName) {
      setNameError("Workflow name is required.");
      return;
    }
    if (trimmedName.length > 160) {
      setNameError("Workflow name must be 160 characters or fewer.");
      return;
    }
    setNameError(null);
    setSubmitError(null);
    setIsConflict(false);
    setIsSubmitting(true);

    try {
      const updated = await updateWorkflow(
        workflow.id,
        {
          name: trimmedName,
          description: trimmedDescription.length > 0 ? trimmedDescription : null,
          ...(status !== "KEEP_ACTIVE" ? { status } : {}),
          expectedRevision: workflow.draftRevision,
        },
        { workspaceId },
      );
      onOpenChange(false);
      onUpdated(updated);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        setSubmitError("Authentication is required to edit workflows.");
      } else if (isForbiddenError(error)) {
        setSubmitError("You do not have permission to edit workflows in this workspace (requires EDITOR role).");
      } else if (error instanceof ApiError && error.status === 409) {
        setIsConflict(true);
        setSubmitError("This workflow was modified elsewhere. Reload the list and retry with the latest revision.");
      } else if (error instanceof ApiError) {
        setSubmitError(error.message);
      } else {
        setSubmitError("Unable to update workflow right now. Please try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isSubmitting && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit workflow metadata</DialogTitle>
          <DialogDescription>
            Revision <code className="font-mono">r{workflow.draftRevision}</code>. Uses optimistic
            concurrency checks to avoid overwriting concurrent updates.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-4">
          {submitError ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)]"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
              {isConflict ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onOpenChange(false);
                      onConflictReload();
                    }}
                  >
                    Reload workflows
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-workflow-name"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Name <span className="text-[var(--error)]">*</span>
            </label>
            <Input
              id="edit-workflow-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) setNameError(null);
              }}
              maxLength={160}
              invalid={Boolean(nameError)}
              disabled={isSubmitting}
            />
            {nameError ? (
              <p className="text-[12px] leading-[16px] text-[var(--error)]">{nameError}</p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-workflow-description"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Description
            </label>
            <Textarea
              id="edit-workflow-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
              disabled={isSubmitting}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-workflow-status"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Status
            </label>
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as EditableWorkflowStatus | "KEEP_ACTIVE")}
              disabled={isSubmitting}
            >
              <SelectTrigger id="edit-workflow-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {workflow.status === "ACTIVE" ? (
                  <SelectItem value="KEEP_ACTIVE">Active (unchanged)</SelectItem>
                ) : null}
                <SelectItem value="DRAFT">Draft</SelectItem>
                <SelectItem value="PAUSED">Paused</SelectItem>
                <SelectItem value="ARCHIVED">Archived</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
              Activating a workflow is not exposed via the metadata PATCH endpoint.
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? "Saving..." : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
