import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { getFieldIssues } from "../../node-status";
import { FieldRow } from "../fields";
import type { NodeConfigFormProps } from "./types";

export function MergeForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  const cfg = node.config;
  const joinPolicy = cfg.joinPolicy === "ALL_ACTIVE" ? "ALL_ACTIVE" : "ANY_ACTIVE";
  const outputMode =
    cfg.outputMode === "array" || cfg.outputMode === "shallow_merge" ? cfg.outputMode : "keyed";

  return (
    <div className="flex flex-col gap-3">
      <FieldRow
        htmlFor="cfg-merge-policy"
        label="Join policy"
        required
        description="Controls whether downstream execution proceeds on the first active input (ANY_ACTIVE) or waits for all active branches (ALL_ACTIVE)."
        issues={getFieldIssues(issues, "config.joinPolicy")}
      >
        <Select value={joinPolicy} onValueChange={(next) => patchConfig({ joinPolicy: next })}>
          <SelectTrigger id="cfg-merge-policy">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ANY_ACTIVE">ANY_ACTIVE</SelectItem>
            <SelectItem value="ALL_ACTIVE">ALL_ACTIVE</SelectItem>
          </SelectContent>
        </Select>
      </FieldRow>

      <FieldRow
        htmlFor="cfg-merge-output"
        label="Output mode"
        required
        description="Determines how inputs from Input A and Input B are combined."
        issues={getFieldIssues(issues, "config.outputMode")}
      >
        <Select value={outputMode} onValueChange={(next) => patchConfig({ outputMode: next })}>
          <SelectTrigger id="cfg-merge-output">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="keyed">Keyed object</SelectItem>
            <SelectItem value="array">Array of inputs</SelectItem>
            <SelectItem value="shallow_merge">Shallow merge</SelectItem>
          </SelectContent>
        </Select>
      </FieldRow>

      <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
        Exposes two input ports: <code className="font-mono text-[var(--text)]">input_a</code> and{" "}
        <code className="font-mono text-[var(--text)]">input_b</code>. Both ports accept any data
        type.
      </div>
    </div>
  );
}
