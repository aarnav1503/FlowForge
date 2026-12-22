import {
  Archive,
  Ban,
  CheckCircle2,
  Clock,
  FileEdit,
  Loader2,
  PauseCircle,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { StatusTone } from "@/components/ui";
import type { ExecutionStatus, ExecutionTriggerType, WorkflowStatus } from "./types";

export interface StatusPresentation {
  tone: StatusTone;
  label: string;
  icon: LucideIcon;
}

const EXECUTION_STATUS_MAP: Record<ExecutionStatus, StatusPresentation> = {
  QUEUED: { tone: "neutral", label: "Queued", icon: Clock },
  RUNNING: { tone: "info", label: "Running", icon: Loader2 },
  WAITING: { tone: "warning", label: "Waiting", icon: Clock },
  COMPLETED: { tone: "success", label: "Succeeded", icon: CheckCircle2 },
  FAILED: { tone: "error", label: "Failed", icon: XCircle },
  CANCELLED: { tone: "neutral", label: "Cancelled", icon: Ban },
};

const WORKFLOW_STATUS_MAP: Record<WorkflowStatus, StatusPresentation> = {
  DRAFT: { tone: "neutral", label: "Draft", icon: FileEdit },
  ACTIVE: { tone: "success", label: "Active", icon: CheckCircle2 },
  PAUSED: { tone: "warning", label: "Paused", icon: PauseCircle },
  ARCHIVED: { tone: "neutral", label: "Archived", icon: Archive },
};

const TRIGGER_LABELS: Record<ExecutionTriggerType, string> = {
  MANUAL: "Manual",
  WEBHOOK: "Webhook",
  RETRY: "Retry",
  SCHEDULE: "Schedule",
};

export function getExecutionStatusPresentation(status: ExecutionStatus): StatusPresentation {
  return EXECUTION_STATUS_MAP[status];
}

export function getWorkflowStatusPresentation(status: WorkflowStatus): StatusPresentation {
  return WORKFLOW_STATUS_MAP[status];
}

export function formatTriggerType(triggerType: ExecutionTriggerType): string {
  return TRIGGER_LABELS[triggerType];
}
