import { Info } from "lucide-react";
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { getFieldIssues } from "../../node-status";
import { FieldRow } from "../fields";
import type { NodeConfigFormProps } from "./types";

export function WebhookTriggerForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  const cfg = node.config;
  const methodIssues = getFieldIssues(issues, "config.expectedMethod");
  const authModeIssues = getFieldIssues(issues, "config.authMode");
  const sigIssues = getFieldIssues(issues, "config.signatureHeader");
  const idemIssues = getFieldIssues(issues, "config.idempotencyHeader");
  const dedupIssues = getFieldIssues(issues, "config.dedupWindowSeconds");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
        <Info className="mt-0.5 size-3.5 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
        <span>
          This defines the node&apos;s incoming webhook contract. Live webhook URLs and signing
          secrets are created and stored encrypted by the backend Triggers API — never place raw
          secrets here.
        </span>
      </div>

      <FieldRow
        htmlFor="cfg-expected-method"
        label="Expected HTTP method"
        required
        issues={methodIssues}
      >
        <Select
          value={typeof cfg.expectedMethod === "string" ? cfg.expectedMethod : "POST"}
          onValueChange={(expectedMethod) => patchConfig({ expectedMethod })}
        >
          <SelectTrigger id="cfg-expected-method">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="POST">POST</SelectItem>
            <SelectItem value="PUT">PUT</SelectItem>
            <SelectItem value="GET">GET</SelectItem>
          </SelectContent>
        </Select>
      </FieldRow>

      <FieldRow
        htmlFor="cfg-auth-mode"
        label="Authentication mode"
        required
        issues={authModeIssues}
      >
        <Select
          value={typeof cfg.authMode === "string" ? cfg.authMode : "hmac_sha256"}
          onValueChange={(authMode) => patchConfig({ authMode })}
        >
          <SelectTrigger id="cfg-auth-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="hmac_sha256">HMAC-SHA256 signature</SelectItem>
            <SelectItem value="header_token">Header token</SelectItem>
            <SelectItem value="url_secret">URL secret</SelectItem>
          </SelectContent>
        </Select>
      </FieldRow>

      <FieldRow
        htmlFor="cfg-sig-header"
        label="Signature header"
        required
        description="Header name inspected for webhook authentication."
        issues={sigIssues}
      >
        <Input
          id="cfg-sig-header"
          mono
          maxLength={64}
          invalid={sigIssues.some((i) => i.severity === "error")}
          value={typeof cfg.signatureHeader === "string" ? cfg.signatureHeader : ""}
          onChange={(e) => patchConfig({ signatureHeader: e.target.value })}
        />
      </FieldRow>

      <FieldRow
        htmlFor="cfg-idem-header"
        label="Idempotency header"
        required
        description="Optional delivery key header used to prevent duplicate executions."
        issues={idemIssues}
      >
        <Input
          id="cfg-idem-header"
          mono
          maxLength={64}
          invalid={idemIssues.some((i) => i.severity === "error")}
          value={typeof cfg.idempotencyHeader === "string" ? cfg.idempotencyHeader : ""}
          onChange={(e) => patchConfig({ idempotencyHeader: e.target.value })}
        />
      </FieldRow>

      <FieldRow
        htmlFor="cfg-dedup-window"
        label="Deduplication window (seconds)"
        required
        description="Allowed range: 60 to 604,800 seconds (7 days)."
        issues={dedupIssues}
      >
        <Input
          id="cfg-dedup-window"
          type="number"
          mono
          min={60}
          max={604800}
          invalid={dedupIssues.some((i) => i.severity === "error")}
          value={typeof cfg.dedupWindowSeconds === "number" ? cfg.dedupWindowSeconds : 86400}
          onChange={(e) => patchConfig({ dedupWindowSeconds: Number(e.target.value) })}
        />
      </FieldRow>
    </div>
  );
}
