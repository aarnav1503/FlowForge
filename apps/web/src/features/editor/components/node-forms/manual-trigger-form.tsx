import { Info } from "lucide-react";
import { getFieldIssues } from "../../node-status";
import { JsonObjectField } from "../fields";
import type { NodeConfigFormProps } from "./types";

export function ManualTriggerForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2 rounded-[6px] border border-[var(--information-border)] bg-[var(--information-subtle)] px-3 py-2 text-[12px] leading-[16px] text-[var(--information)]">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          This workflow starts manually from the UI or API. No additional configuration is required
          to save a valid manual trigger. At runtime the trigger emits{" "}
          <code className="font-mono">{"{ triggeredAt, source: \"manual\", body }"}</code>.
        </span>
      </div>

      <JsonObjectField
        id="cfg-sample-payload"
        label="Sample payload (JSON)"
        value={node.config.samplePayload ?? {}}
        description="Optional JSON object exposed as trigger.body for testing and simulation. Live manual runs supply their own trigger input payload."
        issues={getFieldIssues(issues, "config.samplePayload")}
        onChangeObject={(samplePayload) => patchConfig({ samplePayload })}
      />
    </div>
  );
}
