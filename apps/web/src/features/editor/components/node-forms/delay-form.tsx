import { WORKFLOW_LIMITS } from "@flowforge/shared";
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

const UNIT_MS: Record<"ms" | "seconds" | "minutes" | "hours", number> = {
  ms: 1,
  seconds: 1_000,
  minutes: 60_000,
  hours: 3_600_000,
};

export function DelayForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  const cfg = node.config;
  const duration = typeof cfg.duration === "number" ? cfg.duration : 5;
  const unit = (
    cfg.unit === "ms" ||
    cfg.unit === "seconds" ||
    cfg.unit === "minutes" ||
    cfg.unit === "hours"
      ? cfg.unit
      : "seconds"
  ) as "ms" | "seconds" | "minutes" | "hours";

  const totalMs = Number.isFinite(duration) ? duration * UNIT_MS[unit] : NaN;
  const durationIssues = getFieldIssues(issues, "config.duration");
  const unitIssues = getFieldIssues(issues, "config.unit");

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <FieldRow
          htmlFor="cfg-delay-duration"
          label="Duration"
          required
          issues={durationIssues}
        >
          <Input
            id="cfg-delay-duration"
            type="number"
            mono
            min={0}
            step="any"
            invalid={durationIssues.some((i) => i.severity === "error")}
            value={Number.isFinite(duration) ? duration : ""}
            onChange={(e) => patchConfig({ duration: Number(e.target.value) })}
          />
        </FieldRow>

        <FieldRow htmlFor="cfg-delay-unit" label="Unit" required issues={unitIssues}>
          <Select value={unit} onValueChange={(nextUnit) => patchConfig({ unit: nextUnit })}>
            <SelectTrigger id="cfg-delay-unit">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ms">Milliseconds</SelectItem>
              <SelectItem value="seconds">Seconds</SelectItem>
              <SelectItem value="minutes">Minutes</SelectItem>
              <SelectItem value="hours">Hours</SelectItem>
            </SelectContent>
          </Select>
        </FieldRow>
      </div>

      <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
        Total wait:{" "}
        <span className="font-mono text-[var(--text)]">
          {Number.isFinite(totalMs) && totalMs >= 0 ? `${Math.round(totalMs).toLocaleString()} ms` : "Invalid"}
        </span>
        . Supported range: {WORKFLOW_LIMITS.minDelayMs} ms to 24 hours.
      </p>
    </div>
  );
}
