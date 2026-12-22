import { Check, Copy } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconButton, StatusBadge } from "@/components/ui";

export interface JsonViewerProps {
  label: string;
  value: unknown;
  present?: boolean;
  truncated?: boolean;
}

/**
 * Formatted JSON viewer that explicitly distinguishes missing data,
 * literal `null`, and empty objects/arrays without overflowing layout.
 */
export function JsonViewer({ label, value, present = true, truncated = false }: JsonViewerProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isMissing = !present || value === undefined;
  const isNull = present && value === null;
  const serialized = useMemo(() => {
    if (isMissing) return "";
    if (isNull) return "null";
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return "[Unserializable value]";
    }
  }, [isMissing, isNull, value]);

  const handleCopy = async () => {
    if (!serialized) return;
    try {
      await navigator.clipboard.writeText(serialized);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted browser contexts.
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] leading-[16px] font-medium text-[var(--text)]">{label}</span>
          {truncated ? <StatusBadge tone="warning" label="Truncated" /> : null}
        </div>
        {!isMissing ? (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label={`Copy ${label}`}
            tooltip={copied ? "Copied" : "Copy JSON"}
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <Check className="size-3.5 text-[var(--success)]" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
          </IconButton>
        ) : null}
      </div>

      {isMissing ? (
        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
          No data recorded.
        </div>
      ) : isNull ? (
        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]">
          null
        </div>
      ) : (
        <pre className="max-h-56 overflow-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-[12px] leading-[18px] break-words whitespace-pre-wrap text-[var(--text)]">
          {serialized}
        </pre>
      )}
    </div>
  );
}
