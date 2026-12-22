import type { NodeManifest } from "@flowforge/node-sdk/manifest";
import { WORKFLOW_LIMITS } from "@flowforge/shared";
import type { NodeRetryPolicy, WorkflowNode } from "@flowforge/workflow-schema";
import { KeyRound } from "lucide-react";
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
} from "@/components/ui";
import { FieldRow } from "./fields";

export interface NodeExecutionPolicyProps {
  node: WorkflowNode;
  manifest?: NodeManifest;
  onUpdateExecutionPolicy: (
    nodeId: string,
    patch: { retryPolicy?: NodeRetryPolicy | undefined; timeoutMs?: number | undefined },
  ) => void;
}

export function NodeExecutionPolicy({
  node,
  manifest,
  onUpdateExecutionPolicy,
}: NodeExecutionPolicyProps) {
  const retry = node.retryPolicy;
  const credentialSlots = manifest?.credentialSlots ?? [];
  const existingRefs = node.credentialRefs ? Object.entries(node.credentialRefs) : [];

  const updateRetry = (patch: Partial<NodeRetryPolicy>) => {
    const base: NodeRetryPolicy = retry ?? {
      maxAttempts: manifest?.defaultRetryPolicy.maxAttempts ?? 1,
      backoffMs: manifest?.defaultRetryPolicy.backoffMs ?? 1000,
      backoffStrategy: manifest?.defaultRetryPolicy.backoffStrategy ?? "exponential",
    };
    onUpdateExecutionPolicy(node.id, { retryPolicy: { ...base, ...patch } });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Node-level Timeout & Retry Policy */}
      <section className="flex flex-col gap-3">
        <h3 className="text-[12px] leading-[16px] font-semibold text-[var(--text)]">
          Retry &amp; timeout policy
        </h3>

        <FieldRow
          htmlFor="node-timeout-ms"
          label="Node timeout override (ms)"
          description={`Optional. Default for this node: ${manifest?.defaultTimeoutMs ?? WORKFLOW_LIMITS.defaultHttpTimeoutMs} ms (max ${WORKFLOW_LIMITS.maxHttpTimeoutMs.toLocaleString()} ms).`}
        >
          <Input
            id="node-timeout-ms"
            type="number"
            mono
            min={100}
            max={WORKFLOW_LIMITS.maxHttpTimeoutMs}
            placeholder="Use node default"
            value={node.timeoutMs ?? ""}
            onChange={(e) => {
              const raw = e.target.value;
              onUpdateExecutionPolicy(node.id, {
                timeoutMs: raw === "" ? undefined : Number(raw),
              });
            }}
          />
        </FieldRow>

        <div className="grid grid-cols-2 gap-2">
          <FieldRow htmlFor="node-retry-attempts" label="Max attempts">
            <Input
              id="node-retry-attempts"
              type="number"
              mono
              min={1}
              max={5}
              value={retry?.maxAttempts ?? manifest?.defaultRetryPolicy.maxAttempts ?? 1}
              onChange={(e) => updateRetry({ maxAttempts: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })}
            />
          </FieldRow>
          <FieldRow htmlFor="node-retry-backoff" label="Backoff (ms)">
            <Input
              id="node-retry-backoff"
              type="number"
              mono
              min={100}
              max={60000}
              value={retry?.backoffMs ?? manifest?.defaultRetryPolicy.backoffMs ?? 1000}
              onChange={(e) => updateRetry({ backoffMs: Math.max(100, Math.min(60000, Number(e.target.value) || 100)) })}
            />
          </FieldRow>
        </div>

        <FieldRow htmlFor="node-retry-strategy" label="Backoff strategy">
          <Select
            value={retry?.backoffStrategy ?? manifest?.defaultRetryPolicy.backoffStrategy ?? "exponential"}
            onValueChange={(value) =>
              updateRetry({ backoffStrategy: value === "fixed" ? "fixed" : "exponential" })
            }
          >
            <SelectTrigger id="node-retry-strategy">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fixed">Fixed</SelectItem>
              <SelectItem value="exponential">Exponential</SelectItem>
            </SelectContent>
          </Select>
        </FieldRow>
      </section>

      {/* Credential references (read-only honest boundary) */}
      <section className="flex flex-col gap-2.5 border-t border-[var(--border)] pt-4">
        <div className="flex items-center gap-2">
          <KeyRound className="size-3.5 text-[var(--icon-muted)]" aria-hidden="true" />
          <h3 className="text-[12px] leading-[16px] font-semibold text-[var(--text)]">
            Credential references
          </h3>
        </div>

        {existingRefs.length > 0 ? (
          <ul className="flex flex-col gap-1.5">
            {existingRefs.map(([slot, refId]) => (
              <li
                key={slot}
                className="flex flex-col gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-medium text-[var(--text)]">{slot}</span>
                  <StatusBadge tone="warning" label="Unresolved" />
                </div>
                <span className="break-all font-mono text-[12px] text-[var(--text-secondary)]">
                  {refId}
                </span>
              </li>
            ))}
          </ul>
        ) : credentialSlots.length > 0 ? (
          <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
            Supported slots:{" "}
            {credentialSlots.map((slot) => slot.label).join(", ")}. No credential references are
            currently attached.
          </p>
        ) : (
          <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
            This node does not declare credential slots.
          </p>
        )}

        <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
          Credential vault management is not yet exposed by the backend API. Existing UUID
          references are preserved untouched; never store raw secrets in workflow configuration.
        </p>
      </section>
    </div>
  );
}
