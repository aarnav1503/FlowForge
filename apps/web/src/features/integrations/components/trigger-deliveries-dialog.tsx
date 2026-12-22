import { CheckCircle2, Copy, RefreshCw, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { JsonViewer } from "@/features/simulation/components/json-viewer";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listTriggerDeliveries } from "../integrations-api";
import type { TriggerDto, WebhookDeliveryDto, WebhookDeliveryStatus } from "../types";

export interface TriggerDeliveriesDialogProps {
  trigger: TriggerDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function getDeliveryBadge(status: WebhookDeliveryStatus) {
  switch (status) {
    case "ACCEPTED":
      return <StatusBadge tone="success" icon={CheckCircle2} label="Accepted" />;
    case "DUPLICATE":
      return <StatusBadge tone="info" icon={Copy} label="Duplicate" />;
    default:
      return <StatusBadge tone="error" icon={XCircle} label="Rejected" />;
  }
}

export function TriggerDeliveriesDialog({
  trigger,
  open,
  onOpenChange,
}: TriggerDeliveriesDialogProps) {
  const [deliveries, setDeliveries] = useState<WebhookDeliveryDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!trigger) return;
      const seq = ++reqSeqRef.current;
      setIsLoading(true);
      setError(null);
      try {
        const res = await listTriggerDeliveries(trigger.id, {}, { signal });
        if (signal?.aborted || seq !== reqSeqRef.current) return;
        setDeliveries(res.items);
        setHasMore(res.pageInfo.hasMore);
      } catch (err) {
        if (signal?.aborted || seq !== reqSeqRef.current) return;
        setError(err instanceof Error ? err.message : "Failed to load delivery history.");
      } finally {
        if (!signal?.aborted && seq === reqSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [trigger],
  );

  useEffect(() => {
    if (!open || !trigger) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, open, trigger]);

  if (!trigger) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(720px,calc(100vw-32px))]">
        <DialogHeader>
          <DialogTitle>Webhook deliveries — {trigger.name}</DialogTitle>
          <DialogDescription>
            Recent delivery attempts with redacted request headers. Sensitive headers and secrets
            are stripped by the backend before persistence.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-end">
          <Button size="sm" variant="secondary" disabled={isLoading} onClick={() => void load()}>
            <RefreshCw className={cn(isLoading && "animate-spin")} aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </div>

        <div className="max-h-[min(460px,65dvh)] overflow-y-auto">
          {isLoading ? (
            <LoadingState label="Loading delivery history" description="Fetching redacted logs..." />
          ) : error ? (
            <ErrorState
              title="Unable to load deliveries"
              description={error}
              action={<Button onClick={() => void load()}>Retry</Button>}
            />
          ) : deliveries.length === 0 ? (
            <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-6 text-center text-[13px] text-[var(--text-secondary)]">
              No webhook deliveries have been recorded for this trigger yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {deliveries.map((delivery) => (
                <li
                  key={delivery.id}
                  className="flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {getDeliveryBadge(delivery.status)}
                      <code className="font-mono font-semibold text-[var(--text)]">
                        {delivery.httpMethod}
                      </code>
                      <span className="font-mono text-[var(--text-secondary)]">
                        {delivery.payloadBytes} bytes
                      </span>
                      {delivery.errorCode ? (
                        <code className="font-mono text-[var(--error)]">{delivery.errorCode}</code>
                      ) : null}
                    </div>
                    <time
                      dateTime={delivery.receivedAt}
                      className="text-[var(--text-secondary)]"
                    >
                      {formatTimestamp(delivery.receivedAt)}
                    </time>
                  </div>

                  {delivery.executionId ? (
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="text-[var(--text-secondary)]">Execution:</span>
                      <Link
                        to={`/workflows/${encodeURIComponent(trigger.workflowId)}?mode=runs&executionId=${encodeURIComponent(delivery.executionId)}`}
                        className="font-mono text-[var(--accent)] hover:underline"
                        onClick={() => onOpenChange(false)}
                      >
                        {delivery.executionId}
                      </Link>
                    </div>
                  ) : null}

                  <JsonViewer
                    label="Redacted headers"
                    value={delivery.headersRedacted}
                  />
                </li>
              ))}
              {hasMore ? (
                <li className="text-center text-[12px] text-[var(--text-secondary)]">
                  Showing most recent {deliveries.length} deliveries.
                </li>
              ) : null}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
