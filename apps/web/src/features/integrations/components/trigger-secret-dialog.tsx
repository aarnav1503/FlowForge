import { AlertTriangle, Check, Copy, ShieldAlert } from "lucide-react";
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
import type { TriggerWithOneTimeSecretDto } from "../types";

export interface TriggerSecretDialogProps {
  secretPayload: TriggerWithOneTimeSecretDto | null;
  reason: "created" | "rotated";
  onClose: () => void;
}

/**
 * Displays a newly created or rotated webhook signing secret EXACTLY ONCE.
 * The secret exists solely in transient React state and is never written to
 * localStorage, sessionStorage, URLs, or console logs.
 */
export function TriggerSecretDialog({
  secretPayload,
  reason,
  onClose,
}: TriggerSecretDialogProps) {
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    setCopiedSecret(false);
    setCopiedUrl(false);
  }, [secretPayload?.id, secretPayload?.webhookSecret]);

  if (!secretPayload) {
    return null;
  }

  const copyText = async (value: string, kind: "secret" | "url") => {
    try {
      await navigator.clipboard.writeText(value);
      if (kind === "secret") setCopiedSecret(true);
      else setCopiedUrl(true);
    } catch {
      // Clipboard API may be unavailable in restricted contexts; user can still select & copy manually.
    }
  };

  return (
    <Dialog
      open={Boolean(secretPayload)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="w-[min(520px,calc(100vw-32px))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="size-4 text-[var(--warning)]" aria-hidden="true" />
            <span>
              {reason === "created" ? "Webhook trigger created" : "Webhook signing secret rotated"}
            </span>
          </DialogTitle>
          <DialogDescription>
            Store this signing secret securely now. FlowForge encrypts it at rest with AES-256-GCM
            and will never display it again.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning)]"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Once you close this dialog, the plaintext secret is cleared from memory and cannot be
              retrieved. Rotate the secret if lost.
            </span>
          </div>

          {secretPayload.webhookUrl ? (
            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-[var(--text)]">Webhook endpoint path</span>
              <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-[var(--text)]">
                  {secretPayload.webhookUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Copy webhook URL"
                  onClick={() => void copyText(secretPayload.webhookUrl!, "url")}
                >
                  {copiedUrl ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  <span>{copiedUrl ? "Copied" : "Copy"}</span>
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-[var(--text)]">
              Signing secret (shown once)
            </span>
            <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2">
              <code
                data-testid="one-time-webhook-secret"
                className="min-w-0 flex-1 break-all font-mono text-[12px] text-[var(--text)]"
              >
                {secretPayload.webhookSecret}
              </code>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-label="Copy signing secret"
                onClick={() => void copyText(secretPayload.webhookSecret, "secret")}
              >
                {copiedSecret ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                <span>{copiedSecret ? "Copied" : "Copy"}</span>
              </Button>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="primary" onClick={onClose}>
            I&apos;ve stored this secret
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
