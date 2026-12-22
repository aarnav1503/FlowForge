import { isValidIanaTimezone, parseCronExpression } from "@flowforge/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  ListChecks,
  Lock,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Webhook,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "@/components/feedback";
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
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { FieldRow } from "@/features/editor/components/fields";
import type { WorkflowSummary } from "@/features/workflows/types";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import { formatShortId, formatTimestamp } from "@/lib/format";
import {
  createScheduleTrigger,
  createWebhookTrigger,
  deleteTrigger,
  disableTrigger,
  enableTrigger,
  listWorkflowTriggers,
  rotateTriggerSecret,
  updateTrigger,
} from "../integrations-api";
import type {
  ScheduleCatchUpPolicy,
  TriggerDto,
  TriggerWithOneTimeSecretDto,
  WebhookAuthMode,
  WebhookExpectedMethod,
} from "../types";
import { TriggerDeliveriesDialog } from "./trigger-deliveries-dialog";
import { TriggerSecretDialog } from "./trigger-secret-dialog";

export interface WorkflowTriggersManagerProps {
  workflow: WorkflowSummary;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function WorkflowTriggersManager({ workflow }: WorkflowTriggersManagerProps) {
  const [triggers, setTriggers] = useState<TriggerDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create dialogs
  const [createWebhookOpen, setCreateWebhookOpen] = useState(false);
  const [createScheduleOpen, setCreateScheduleOpen] = useState(false);
  const [editingTrigger, setEditingTrigger] = useState<TriggerDto | null>(null);
  const [rotateConfirm, setRotateConfirm] = useState<TriggerDto | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<TriggerDto | null>(null);
  const [deliveriesTarget, setDeliveriesTarget] = useState<TriggerDto | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState<{
    payload: TriggerWithOneTimeSecretDto;
    reason: "created" | "rotated";
  } | null>(null);

  // Webhook create form state
  const [whName, setWhName] = useState("");
  const [whMethod, setWhMethod] = useState<WebhookExpectedMethod>("POST");
  const [whAuthMode, setWhAuthMode] = useState<WebhookAuthMode>("HMAC_SHA256");
  const [whSigHeader, setWhSigHeader] = useState("x-flowforge-signature");
  const [whTsHeader, setWhTsHeader] = useState("x-flowforge-timestamp");
  const [whTokenHeader, setWhTokenHeader] = useState("x-flowforge-token");
  const [whDeliveryHeader, setWhDeliveryHeader] = useState("idempotency-key");
  const [whContentTypes, setWhContentTypes] = useState("application/json");
  const [whEnabled, setWhEnabled] = useState(true);
  const [whSubmitting, setWhSubmitting] = useState(false);
  const [whFormError, setWhFormError] = useState<string | null>(null);

  // Schedule create form state
  const [schName, setSchName] = useState("");
  const [schCron, setSchCron] = useState("0 * * * *");
  const [schTimezone, setSchTimezone] = useState("UTC");
  const [schPolicy, setSchPolicy] = useState<ScheduleCatchUpPolicy>("SKIP_MISSED");
  const [schPayload, setSchPayload] = useState("{}");
  const [schEnabled, setSchEnabled] = useState(true);
  const [schSubmitting, setSchSubmitting] = useState(false);
  const [schFormError, setSchFormError] = useState<string | null>(null);

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editMethod, setEditMethod] = useState<WebhookExpectedMethod>("POST");
  const [editContentTypes, setEditContentTypes] = useState("application/json");
  const [editCron, setEditCron] = useState("");
  const [editTimezone, setEditTimezone] = useState("UTC");
  const [editPolicy, setEditPolicy] = useState<ScheduleCatchUpPolicy>("SKIP_MISSED");
  const [editPayload, setEditPayload] = useState("{}");
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editFormError, setEditFormError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);

  const loadTriggers = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++reqSeqRef.current;
      setIsLoading(true);
      setError(null);
      setActionError(null);
      try {
        const res = await listWorkflowTriggers(workflow.id, { signal });
        if (signal?.aborted || seq !== reqSeqRef.current) return;
        setTriggers(res.items);
      } catch (err) {
        if (signal?.aborted || seq !== reqSeqRef.current) return;
        setError(err instanceof Error ? err : new Error("Failed to load triggers."));
      } finally {
        if (!signal?.aborted && seq === reqSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [workflow.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadTriggers(controller.signal);
    return () => controller.abort();
  }, [loadTriggers]);

  const handleCreateWebhook = async () => {
    setWhFormError(null);
    const name = whName.trim();
    if (!name) {
      setWhFormError("Trigger name is required.");
      return;
    }
    const contentTypes = whContentTypes
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (contentTypes.length === 0 || contentTypes.length > 5) {
      setWhFormError("Specify 1 to 5 comma-separated content types (e.g. application/json).");
      return;
    }
    if (!whSigHeader.trim() || !whTsHeader.trim() || !whTokenHeader.trim() || !whDeliveryHeader.trim()) {
      setWhFormError("Header names must not be empty.");
      return;
    }

    setWhSubmitting(true);
    try {
      const created = await createWebhookTrigger(workflow.id, {
        name,
        enabled: whEnabled,
        authMode: whAuthMode,
        expectedMethod: whMethod,
        signatureHeader: whSigHeader.trim().toLowerCase(),
        timestampHeader: whTsHeader.trim().toLowerCase(),
        tokenHeader: whTokenHeader.trim().toLowerCase(),
        deliveryIdHeader: whDeliveryHeader.trim().toLowerCase(),
        allowedContentTypes: contentTypes,
      });
      setCreateWebhookOpen(false);
      setWhName("");
      setOneTimeSecret({ payload: created, reason: "created" });
      await loadTriggers();
    } catch (err) {
      setWhFormError(
        err instanceof ApiError ? err.message : "Failed to create webhook trigger.",
      );
    } finally {
      setWhSubmitting(false);
    }
  };

  const handleCreateSchedule = async () => {
    setSchFormError(null);
    const name = schName.trim();
    if (!name) {
      setSchFormError("Trigger name is required.");
      return;
    }
    const cron = schCron.trim();
    try {
      parseCronExpression(cron);
    } catch (err) {
      setSchFormError(err instanceof Error ? err.message : "Invalid cron expression.");
      return;
    }
    const tz = schTimezone.trim();
    if (!isValidIanaTimezone(tz)) {
      setSchFormError("Enter a valid IANA timezone (e.g. UTC, America/New_York, Asia/Kolkata).");
      return;
    }
    let parsedPayload: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(schPayload.trim() || "{}") as unknown;
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        setSchFormError("Payload must be a JSON object.");
        return;
      }
      parsedPayload = raw as Record<string, unknown>;
    } catch {
      setSchFormError("Payload contains invalid JSON.");
      return;
    }

    setSchSubmitting(true);
    try {
      await createScheduleTrigger(workflow.id, {
        name,
        enabled: schEnabled,
        cronExpression: cron,
        timezone: tz,
        catchUpPolicy: schPolicy,
        payload: parsedPayload,
      });
      setCreateScheduleOpen(false);
      setSchName("");
      await loadTriggers();
    } catch (err) {
      setSchFormError(
        err instanceof ApiError ? err.message : "Failed to create schedule trigger.",
      );
    } finally {
      setSchSubmitting(false);
    }
  };

  const openEditDialog = (trigger: TriggerDto) => {
    const cfg = asRecord(trigger.config);
    setEditName(trigger.name);
    setEditMethod(cfg.expectedMethod === "PUT" ? "PUT" : "POST");
    setEditContentTypes(
      Array.isArray(cfg.allowedContentTypes)
        ? cfg.allowedContentTypes.join(", ")
        : "application/json",
    );
    setEditCron(typeof cfg.cronExpression === "string" ? cfg.cronExpression : "0 * * * *");
    setEditTimezone(typeof cfg.timezone === "string" ? cfg.timezone : "UTC");
    setEditPolicy(cfg.catchUpPolicy === "RUN_ONCE" ? "RUN_ONCE" : "SKIP_MISSED");
    setEditPayload(JSON.stringify(cfg.payload ?? {}, null, 2));
    setEditFormError(null);
    setEditingTrigger(trigger);
  };

  const handleSaveEdit = async () => {
    if (!editingTrigger) return;
    setEditFormError(null);
    const name = editName.trim();
    if (!name) {
      setEditFormError("Trigger name is required.");
      return;
    }

    let body: Parameters<typeof updateTrigger>[1];
    if (editingTrigger.type === "SCHEDULE") {
      try {
        parseCronExpression(editCron.trim());
      } catch (err) {
        setEditFormError(err instanceof Error ? err.message : "Invalid cron expression.");
        return;
      }
      if (!isValidIanaTimezone(editTimezone.trim())) {
        setEditFormError("Enter a valid IANA timezone.");
        return;
      }
      let payload: Record<string, unknown>;
      try {
        const raw = JSON.parse(editPayload.trim() || "{}") as unknown;
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
          setEditFormError("Payload must be a JSON object.");
          return;
        }
        payload = raw as Record<string, unknown>;
      } catch {
        setEditFormError("Payload contains invalid JSON.");
        return;
      }
      body = {
        name,
        cronExpression: editCron.trim(),
        timezone: editTimezone.trim(),
        catchUpPolicy: editPolicy,
        payload,
      };
    } else {
      const allowedContentTypes = editContentTypes
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (allowedContentTypes.length === 0 || allowedContentTypes.length > 5) {
        setEditFormError("Specify 1 to 5 comma-separated content types.");
        return;
      }
      body = {
        name,
        expectedMethod: editMethod,
        allowedContentTypes,
      };
    }

    setEditSubmitting(true);
    try {
      const updated = await updateTrigger(editingTrigger.id, body);
      setTriggers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setEditingTrigger(null);
    } catch (err) {
      setEditFormError(err instanceof ApiError ? err.message : "Failed to update trigger.");
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleToggleEnabled = async (trigger: TriggerDto) => {
    setActionError(null);
    setBusyId(trigger.id);
    try {
      const updated = trigger.enabled
        ? await disableTrigger(trigger.id)
        : await enableTrigger(trigger.id);
      setTriggers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : `Failed to ${trigger.enabled ? "disable" : "enable"} trigger.`,
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRotateSecret = async () => {
    if (!rotateConfirm) return;
    setActionError(null);
    setBusyId(rotateConfirm.id);
    try {
      const rotated = await rotateTriggerSecret(rotateConfirm.id);
      setRotateConfirm(null);
      setTriggers((prev) =>
        prev.map((t) => (t.id === rotated.id ? { ...t, secretHint: rotated.secretHint } : t)),
      );
      setOneTimeSecret({ payload: rotated, reason: "rotated" });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Failed to rotate webhook secret.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setActionError(null);
    setBusyId(deleteConfirm.id);
    try {
      await deleteTrigger(deleteConfirm.id);
      setTriggers((prev) => prev.filter((t) => t.id !== deleteConfirm.id));
      setDeleteConfirm(null);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Failed to delete trigger.");
    } finally {
      setBusyId(null);
    }
  };

  if (isLoading) {
    return (
      <LoadingState
        label="Loading triggers"
        description={`Fetching registered triggers for ${workflow.name}...`}
      />
    );
  }

  if (error) {
    if (isUnauthenticatedError(error)) {
      return (
        <EmptyState
          icon={Lock}
          title="Authentication required"
          description="Sign in to view or manage live webhook and schedule triggers."
          meta={<StatusBadge tone="warning" label="Not signed in" />}
          action={<Button onClick={() => void loadTriggers()}>Retry</Button>}
        />
      );
    }
    return (
      <ErrorState
        title={isForbiddenError(error) ? "Access denied" : "Unable to load triggers"}
        description={error.message}
        action={<Button onClick={() => void loadTriggers()}>Retry</Button>}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium text-[var(--text)]">{workflow.name}</span>
          <StatusBadge
            tone="neutral"
            label={`${triggers.length} trigger${triggers.length === 1 ? "" : "s"}`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => void loadTriggers()}>
            <RefreshCw aria-hidden="true" />
            <span>Refresh</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setSchFormError(null);
              setCreateScheduleOpen(true);
            }}
          >
            <Clock aria-hidden="true" />
            <span>New schedule</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setWhFormError(null);
              setCreateWebhookOpen(true);
            }}
          >
            <Plus aria-hidden="true" />
            <span>New webhook</span>
          </Button>
        </div>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-[var(--error-border)] bg-[var(--error-subtle)] px-3 py-2 text-[12px] text-[var(--error)]"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      ) : null}

      {triggers.length === 0 ? (
        <EmptyState
          icon={Webhook}
          title="No live triggers registered"
          description="Create a webhook or cron schedule trigger for this workflow. Creating a trigger pins it to a validated immutable workflow version."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => setCreateWebhookOpen(true)}>
                New webhook trigger
              </Button>
              <Button variant="secondary" onClick={() => setCreateScheduleOpen(true)}>
                New schedule trigger
              </Button>
            </div>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {triggers.map((trigger) => {
            const cfg = asRecord(trigger.config);
            const busy = busyId === trigger.id;
            const isWebhook = trigger.type === "WEBHOOK";

            return (
              <li
                key={trigger.id}
                className="flex flex-col gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {isWebhook ? (
                        <Webhook className="size-4 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                      ) : (
                        <Clock className="size-4 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                      )}
                      <h3 className="truncate text-[13px] font-semibold text-[var(--text)]">
                        {trigger.name}
                      </h3>
                      <StatusBadge
                        tone={trigger.enabled ? "success" : "neutral"}
                        icon={trigger.enabled ? CheckCircle2 : PauseCircle}
                        label={trigger.enabled ? "Enabled" : "Disabled"}
                      />
                      <StatusBadge tone="info" label={isWebhook ? "Webhook" : "Schedule"} />
                      {trigger.lastErrorCode ? (
                        <StatusBadge tone="error" label={trigger.lastErrorCode} />
                      ) : null}
                    </div>
                    <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                      ID: {formatShortId(trigger.id)} · Pinned version:{" "}
                      {formatShortId(trigger.workflowVersionId)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void handleToggleEnabled(trigger)}
                    >
                      {trigger.enabled ? (
                        <>
                          <PauseCircle aria-hidden="true" />
                          <span>Disable</span>
                        </>
                      ) : (
                        <>
                          <Play aria-hidden="true" />
                          <span>Enable</span>
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => openEditDialog(trigger)}
                    >
                      <Pencil aria-hidden="true" />
                      <span>Edit</span>
                    </Button>
                    {isWebhook ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setDeliveriesTarget(trigger)}
                        >
                          <ListChecks aria-hidden="true" />
                          <span>Deliveries</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setRotateConfirm(trigger)}
                        >
                          <KeyRound aria-hidden="true" />
                          <span>Rotate secret</span>
                        </Button>
                      </>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`Delete ${trigger.name}`}
                      onClick={() => setDeleteConfirm(trigger)}
                      className="text-[var(--error)] hover:bg-[var(--error-subtle)] hover:text-[var(--error)]"
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                {isWebhook ? (
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2">
                      <dt className="text-[var(--text-secondary)]">Webhook endpoint path</dt>
                      <dd className="break-all font-mono text-[var(--text)]">
                        {trigger.webhookUrl ?? "Unavailable"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Method &amp; auth</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {String(cfg.expectedMethod ?? "POST")} ·{" "}
                        {trigger.webhookAuthMode ?? "HMAC_SHA256"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Signing secret</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {trigger.secretHint ? `${trigger.secretHint} (encrypted)` : "Encrypted"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Last triggered</dt>
                      <dd className="text-[var(--text)]">
                        {trigger.lastTriggeredAt ? formatTimestamp(trigger.lastTriggeredAt) : "Never"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Last failure</dt>
                      <dd className="text-[var(--text)]">
                        {trigger.lastFailureAt ? formatTimestamp(trigger.lastFailureAt) : "None"}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-[var(--text-secondary)]">Allowed content types</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {Array.isArray(cfg.allowedContentTypes)
                          ? cfg.allowedContentTypes.join(", ")
                          : "application/json"}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="text-[var(--text-secondary)]">Cron expression</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {String(cfg.cronExpression ?? "—")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Timezone</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {String(cfg.timezone ?? "UTC")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Catch-up policy</dt>
                      <dd className="font-mono text-[var(--text)]">
                        {String(cfg.catchUpPolicy ?? "SKIP_MISSED")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-secondary)]">Next run</dt>
                      <dd className="text-[var(--text)]">
                        {trigger.nextRunAt ? formatTimestamp(trigger.nextRunAt) : "Paused"}
                      </dd>
                    </div>
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Create Webhook Dialog */}
      <Dialog open={createWebhookOpen} onOpenChange={setCreateWebhookOpen}>
        <DialogContent className="w-[min(560px,calc(100vw-32px))]">
          <DialogHeader>
            <DialogTitle>New webhook trigger</DialogTitle>
            <DialogDescription>
              Registers a live authenticated endpoint for &ldquo;{workflow.name}&rdquo;. A signing
              secret is generated server-side and shown exactly once.
            </DialogDescription>
          </DialogHeader>

          <div className="flex max-h-[65dvh] flex-col gap-3 overflow-y-auto pr-1">
            {whFormError ? (
              <p role="alert" className="text-[12px] text-[var(--error)]">
                {whFormError}
              </p>
            ) : null}

            <FieldRow htmlFor="new-wh-name" label="Trigger name" required>
              <Input
                id="new-wh-name"
                value={whName}
                maxLength={160}
                placeholder="Order events webhook"
                onChange={(e) => setWhName(e.target.value)}
              />
            </FieldRow>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FieldRow htmlFor="new-wh-method" label="Expected HTTP method" required>
                <Select value={whMethod} onValueChange={(v) => setWhMethod(v as WebhookExpectedMethod)}>
                  <SelectTrigger id="new-wh-method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="POST">POST</SelectItem>
                    <SelectItem value="PUT">PUT</SelectItem>
                  </SelectContent>
                </Select>
              </FieldRow>

              <FieldRow htmlFor="new-wh-auth" label="Authentication mode" required>
                <Select value={whAuthMode} onValueChange={(v) => setWhAuthMode(v as WebhookAuthMode)}>
                  <SelectTrigger id="new-wh-auth">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="HMAC_SHA256">HMAC-SHA256</SelectItem>
                    <SelectItem value="HEADER_TOKEN">Header token</SelectItem>
                  </SelectContent>
                </Select>
              </FieldRow>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FieldRow htmlFor="new-wh-sig" label="Signature header">
                <Input
                  id="new-wh-sig"
                  mono
                  value={whSigHeader}
                  onChange={(e) => setWhSigHeader(e.target.value)}
                />
              </FieldRow>
              <FieldRow htmlFor="new-wh-ts" label="Timestamp header">
                <Input
                  id="new-wh-ts"
                  mono
                  value={whTsHeader}
                  onChange={(e) => setWhTsHeader(e.target.value)}
                />
              </FieldRow>
              <FieldRow htmlFor="new-wh-token" label="Token header">
                <Input
                  id="new-wh-token"
                  mono
                  value={whTokenHeader}
                  onChange={(e) => setWhTokenHeader(e.target.value)}
                />
              </FieldRow>
              <FieldRow htmlFor="new-wh-delivery" label="Idempotency header">
                <Input
                  id="new-wh-delivery"
                  mono
                  value={whDeliveryHeader}
                  onChange={(e) => setWhDeliveryHeader(e.target.value)}
                />
              </FieldRow>
            </div>

            <FieldRow
              htmlFor="new-wh-ct"
              label="Allowed content types"
              description="Comma-separated MIME types (1–5)."
            >
              <Input
                id="new-wh-ct"
                mono
                value={whContentTypes}
                onChange={(e) => setWhContentTypes(e.target.value)}
              />
            </FieldRow>

            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text)]">
              <input
                type="checkbox"
                checked={whEnabled}
                onChange={(e) => setWhEnabled(e.target.checked)}
                className="size-3.5 accent-[var(--accent)]"
              />
              <span>Enable immediately after creation</span>
            </label>
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setCreateWebhookOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={whSubmitting}
              onClick={() => void handleCreateWebhook()}
            >
              {whSubmitting ? "Creating..." : "Create webhook"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Schedule Dialog */}
      <Dialog open={createScheduleOpen} onOpenChange={setCreateScheduleOpen}>
        <DialogContent className="w-[min(560px,calc(100vw-32px))]">
          <DialogHeader>
            <DialogTitle>New schedule trigger</DialogTitle>
            <DialogDescription>
              Schedules automated execution for &ldquo;{workflow.name}&rdquo; using a 5-field cron
              expression and explicit IANA timezone.
            </DialogDescription>
          </DialogHeader>

          <div className="flex max-h-[65dvh] flex-col gap-3 overflow-y-auto pr-1">
            {schFormError ? (
              <p role="alert" className="text-[12px] text-[var(--error)]">
                {schFormError}
              </p>
            ) : null}

            <FieldRow htmlFor="new-sch-name" label="Trigger name" required>
              <Input
                id="new-sch-name"
                value={schName}
                maxLength={160}
                placeholder="Hourly sync"
                onChange={(e) => setSchName(e.target.value)}
              />
            </FieldRow>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FieldRow
                htmlFor="new-sch-cron"
                label="Cron expression"
                required
                description="Standard 5-field UTC/TZ cron (e.g. 0 * * * *)."
              >
                <Input
                  id="new-sch-cron"
                  mono
                  value={schCron}
                  onChange={(e) => setSchCron(e.target.value)}
                />
              </FieldRow>
              <FieldRow
                htmlFor="new-sch-tz"
                label="IANA timezone"
                required
                description="e.g. UTC, America/New_York, Asia/Kolkata."
              >
                <Input
                  id="new-sch-tz"
                  mono
                  value={schTimezone}
                  onChange={(e) => setSchTimezone(e.target.value)}
                />
              </FieldRow>
            </div>

            <FieldRow htmlFor="new-sch-policy" label="Catch-up policy">
              <Select
                value={schPolicy}
                onValueChange={(v) => setSchPolicy(v as ScheduleCatchUpPolicy)}
              >
                <SelectTrigger id="new-sch-policy">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SKIP_MISSED">Skip missed runs</SelectItem>
                  <SelectItem value="RUN_ONCE">Run once after downtime</SelectItem>
                </SelectContent>
              </Select>
            </FieldRow>

            <FieldRow htmlFor="new-sch-payload" label="Trigger payload (JSON object)">
              <Textarea
                id="new-sch-payload"
                mono
                rows={3}
                value={schPayload}
                onChange={(e) => setSchPayload(e.target.value)}
              />
            </FieldRow>

            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text)]">
              <input
                type="checkbox"
                checked={schEnabled}
                onChange={(e) => setSchEnabled(e.target.checked)}
                className="size-3.5 accent-[var(--accent)]"
              />
              <span>Enable immediately after creation</span>
            </label>
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setCreateScheduleOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={schSubmitting}
              onClick={() => void handleCreateSchedule()}
            >
              {schSubmitting ? "Creating..." : "Create schedule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Trigger Dialog */}
      <Dialog
        open={Boolean(editingTrigger)}
        onOpenChange={(open) => {
          if (!open) setEditingTrigger(null);
        }}
      >
        <DialogContent className="w-[min(520px,calc(100vw-32px))]">
          <DialogHeader>
            <DialogTitle>Edit trigger</DialogTitle>
            <DialogDescription>
              Updates apply to future events only and do not affect currently running executions.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            {editFormError ? (
              <p role="alert" className="text-[12px] text-[var(--error)]">
                {editFormError}
              </p>
            ) : null}

            <FieldRow htmlFor="edit-trigger-name" label="Trigger name" required>
              <Input
                id="edit-trigger-name"
                value={editName}
                maxLength={160}
                onChange={(e) => setEditName(e.target.value)}
              />
            </FieldRow>

            {editingTrigger?.type === "WEBHOOK" ? (
              <>
                <FieldRow htmlFor="edit-wh-method" label="Expected HTTP method">
                  <Select
                    value={editMethod}
                    onValueChange={(v) => setEditMethod(v as WebhookExpectedMethod)}
                  >
                    <SelectTrigger id="edit-wh-method">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="POST">POST</SelectItem>
                      <SelectItem value="PUT">PUT</SelectItem>
                    </SelectContent>
                  </Select>
                </FieldRow>
                <FieldRow htmlFor="edit-wh-ct" label="Allowed content types">
                  <Input
                    id="edit-wh-ct"
                    mono
                    value={editContentTypes}
                    onChange={(e) => setEditContentTypes(e.target.value)}
                  />
                </FieldRow>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FieldRow htmlFor="edit-sch-cron" label="Cron expression">
                    <Input
                      id="edit-sch-cron"
                      mono
                      value={editCron}
                      onChange={(e) => setEditCron(e.target.value)}
                    />
                  </FieldRow>
                  <FieldRow htmlFor="edit-sch-tz" label="IANA timezone">
                    <Input
                      id="edit-sch-tz"
                      mono
                      value={editTimezone}
                      onChange={(e) => setEditTimezone(e.target.value)}
                    />
                  </FieldRow>
                </div>
                <FieldRow htmlFor="edit-sch-policy" label="Catch-up policy">
                  <Select
                    value={editPolicy}
                    onValueChange={(v) => setEditPolicy(v as ScheduleCatchUpPolicy)}
                  >
                    <SelectTrigger id="edit-sch-policy">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SKIP_MISSED">Skip missed runs</SelectItem>
                      <SelectItem value="RUN_ONCE">Run once after downtime</SelectItem>
                    </SelectContent>
                  </Select>
                </FieldRow>
                <FieldRow htmlFor="edit-sch-payload" label="Payload (JSON object)">
                  <Textarea
                    id="edit-sch-payload"
                    mono
                    rows={3}
                    value={editPayload}
                    onChange={(e) => setEditPayload(e.target.value)}
                  />
                </FieldRow>
              </>
            )}
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setEditingTrigger(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={editSubmitting}
              onClick={() => void handleSaveEdit()}
            >
              {editSubmitting ? "Saving..." : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rotate Secret Confirmation */}
      <Dialog
        open={Boolean(rotateConfirm)}
        onOpenChange={(open) => {
          if (!open) setRotateConfirm(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rotate webhook signing secret?</DialogTitle>
            <DialogDescription>
              Rotating the secret for &ldquo;{rotateConfirm?.name}&rdquo; immediately invalidates
              the previous signing secret. Update external senders with the new secret shown once.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRotateConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={Boolean(rotateConfirm && busyId === rotateConfirm.id)}
              onClick={() => void handleRotateSecret()}
            >
              Rotate secret
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog
        open={Boolean(deleteConfirm)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirm(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete trigger?</DialogTitle>
            <DialogDescription>
              &ldquo;{deleteConfirm?.name}&rdquo; will be disabled and soft-deleted. Historical
              deliveries and workflow executions remain preserved.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleteConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={Boolean(deleteConfirm && busyId === deleteConfirm.id)}
              onClick={() => void handleDelete()}
              className="bg-[var(--error)] hover:bg-[var(--error)]/90"
            >
              Delete trigger
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TriggerSecretDialog
        secretPayload={oneTimeSecret?.payload ?? null}
        reason={oneTimeSecret?.reason ?? "created"}
        onClose={() => setOneTimeSecret(null)}
      />

      <TriggerDeliveriesDialog
        trigger={deliveriesTarget}
        open={Boolean(deliveriesTarget)}
        onOpenChange={(open) => {
          if (!open) setDeliveriesTarget(null);
        }}
      />
    </div>
  );
}
