import type { ValidationIssue } from "@flowforge/workflow-schema";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, IconButton, Input } from "@/components/ui";
import { FieldRow } from "./field-row";

interface Entry {
  id: string;
  key: string;
  value: string;
}

const SENSITIVE_HEADER_PATTERN = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key)$/i;

let nextEntryId = 1;
function makeEntry(key = "", value = ""): Entry {
  return { id: `kv-${nextEntryId++}`, key, value };
}

function recordToEntries(value: unknown): Entry[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value as Record<string, unknown>).map(([k, v]) =>
    makeEntry(k, typeof v === "string" ? v : String(v ?? "")),
  );
}

function entriesToRecord(entries: Entry[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const k = entry.key.trim();
    if (k.length > 0) {
      result[k] = entry.value;
    }
  }
  return result;
}

export interface KeyValueFieldProps {
  idPrefix: string;
  label: string;
  value: unknown;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  description?: string;
  warnSensitiveHeaders?: boolean;
  issues?: ValidationIssue[];
  onChangeRecord: (next: Record<string, string>) => void;
}

export function KeyValueField({
  idPrefix,
  label,
  value,
  keyPlaceholder = "key",
  valuePlaceholder = "value",
  description,
  warnSensitiveHeaders = false,
  issues = [],
  onChangeRecord,
}: KeyValueFieldProps) {
  const [entries, setEntries] = useState<Entry[]>(() => recordToEntries(value));
  const serializedValue = JSON.stringify(value ?? {});

  useEffect(() => {
    const parsed = JSON.parse(serializedValue) as Record<string, unknown>;
    setEntries((current) => {
      if (JSON.stringify(entriesToRecord(current)) === serializedValue) {
        return current;
      }
      return recordToEntries(parsed);
    });
  }, [serializedValue]);

  const updateEntries = (next: Entry[]) => {
    setEntries(next);
    onChangeRecord(entriesToRecord(next));
  };

  const hasSensitiveLiteral =
    warnSensitiveHeaders &&
    entries.some(
      (entry) =>
        SENSITIVE_HEADER_PATTERN.test(entry.key.trim()) &&
        entry.value.trim().length > 0 &&
        !entry.value.includes("{{"),
    );

  return (
    <FieldRow label={label} description={description} issues={issues}>
      <div className="flex flex-col gap-1.5">
        {entries.length === 0 ? (
          <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
            No entries added.
          </p>
        ) : (
          entries.map((entry, index) => (
            <div key={entry.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] gap-1.5">
              <Input
                id={`${idPrefix}-key-${index}`}
                mono
                aria-label={`${label} key ${index + 1}`}
                placeholder={keyPlaceholder}
                value={entry.key}
                onChange={(event) => {
                  const next = entries.map((item) =>
                    item.id === entry.id ? { ...item, key: event.target.value } : item,
                  );
                  updateEntries(next);
                }}
              />
              <Input
                id={`${idPrefix}-val-${index}`}
                mono
                aria-label={`${label} value ${index + 1}`}
                placeholder={valuePlaceholder}
                value={entry.value}
                onChange={(event) => {
                  const next = entries.map((item) =>
                    item.id === entry.id ? { ...item, value: event.target.value } : item,
                  );
                  updateEntries(next);
                }}
              />
              <IconButton
                size="default"
                variant="ghost"
                aria-label={`Remove ${label} row ${index + 1}`}
                onClick={() => updateEntries(entries.filter((item) => item.id !== entry.id))}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </IconButton>
            </div>
          ))
        )}

        {hasSensitiveLiteral ? (
          <p className="flex items-start gap-1 text-[12px] leading-[16px] text-[var(--warning)]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>Avoid storing literal secrets or API tokens inside workflow headers.</span>
          </p>
        ) : null}

        <div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => updateEntries([...entries, makeEntry()])}
          >
            <Plus aria-hidden="true" />
            <span>Add {label.toLowerCase().replace(/s$/, "")}</span>
          </Button>
        </div>
      </div>
    </FieldRow>
  );
}
