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
  Textarea,
} from "@/components/ui";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import type { WorkflowDetail } from "../types";
import { createWorkflow } from "../workflows-api";

export interface CreateWorkflowDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (workflow: WorkflowDetail) => void;
  workspaceId?: string;
}

export function CreateWorkflowDialog({
  open,
  onOpenChange,
  onCreated,
  workspaceId,
}: CreateWorkflowDialogProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setName("");
      setDescription("");
      setNameError(null);
      setDescriptionError(null);
      setSubmitError(null);
      setIsSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
    let hasValidationError = false;

    if (!trimmedName) {
      setNameError("Workflow name is required.");
      hasValidationError = true;
    } else if (trimmedName.length > 160) {
      setNameError("Workflow name must be 160 characters or fewer.");
      hasValidationError = true;
    } else {
      setNameError(null);
    }

    if (trimmedDescription.length > 2000) {
      setDescriptionError("Description must be 2000 characters or fewer.");
      hasValidationError = true;
    } else {
      setDescriptionError(null);
    }

    if (hasValidationError) {
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);

    try {
      const created = await createWorkflow(
        {
          name: trimmedName,
          description: trimmedDescription.length > 0 ? trimmedDescription : null,
        },
        { workspaceId },
      );
      onOpenChange(false);
      onCreated(created);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        setSubmitError("Authentication is required to create workflows.");
      } else if (isForbiddenError(error)) {
        setSubmitError("You do not have permission to create workflows in this workspace (requires EDITOR role).");
      } else if (error instanceof ApiError) {
        setSubmitError(error.message);
      } else {
        setSubmitError("Unable to create workflow right now. Please try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isSubmitting && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create workflow</DialogTitle>
          <DialogDescription>
            Creates a new draft workflow in the active workspace. Graph editing will be available
            in the visual workflow editor.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-4">
          {submitError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--error)]"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="create-workflow-name"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Name <span className="text-[var(--error)]">*</span>
            </label>
            <Input
              id="create-workflow-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) setNameError(null);
              }}
              placeholder="e.g. Customer registration sync"
              maxLength={160}
              invalid={Boolean(nameError)}
              aria-describedby={nameError ? "create-workflow-name-error" : undefined}
              autoFocus
              disabled={isSubmitting}
            />
            {nameError ? (
              <p
                id="create-workflow-name-error"
                className="text-[12px] leading-[16px] text-[var(--error)]"
              >
                {nameError}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="create-workflow-description"
              className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
            >
              Description{" "}
              <span className="font-normal text-[var(--text-secondary)]">(optional)</span>
            </label>
            <Textarea
              id="create-workflow-description"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                if (descriptionError) setDescriptionError(null);
              }}
              placeholder="Briefly describe what this workflow automates"
              maxLength={2000}
              invalid={Boolean(descriptionError)}
              aria-describedby={descriptionError ? "create-workflow-description-error" : undefined}
              disabled={isSubmitting}
            />
            {descriptionError ? (
              <p
                id="create-workflow-description-error"
                className="text-[12px] leading-[16px] text-[var(--error)]"
              >
                {descriptionError}
              </p>
            ) : null}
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
              {isSubmitting ? "Creating..." : "Create workflow"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
