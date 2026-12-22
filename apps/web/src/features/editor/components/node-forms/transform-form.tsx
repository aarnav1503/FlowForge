import { Plus, Trash2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  IconButton,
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

interface MappingEntry {
  targetKey: string;
  valueType: "template" | "literal";
  value: unknown;
  [key: string]: unknown;
}

type LiteralKind = "string" | "number" | "boolean" | "null" | "preserved_json";

function detectLiteralKind(value: unknown): LiteralKind {
  if (value === null) return "null";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string" || value === undefined) return "string";
  return "preserved_json";
}

function defaultValueForKind(kind: Exclude<LiteralKind, "preserved_json">): unknown {
  switch (kind) {
    case "number":
      return 0;
    case "boolean":
      return false;
    case "null":
      return null;
    default:
      return "";
  }
}

interface LiteralValueEditorProps {
  index: number;
  value: unknown;
  onChange: (nextValue: unknown) => void;
}

function LiteralValueEditor({ index, value, onChange }: LiteralValueEditorProps) {
  const kind = detectLiteralKind(value);
  const [numberDraft, setNumberDraft] = useState(() =>
    typeof value === "number" && Number.isFinite(value) ? String(value) : "",
  );
  const [numberError, setNumberError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof value === "number" && Number.isFinite(value)) {
      setNumberDraft((current) => {
        const parsed = Number(current.trim());
        if (current.trim() !== "" && Number.isFinite(parsed) && parsed === value) {
          return current;
        }
        return String(value);
      });
      setNumberError(null);
    }
  }, [value]);

  const handleKindChange = (nextKind: string) => {
    if (
      nextKind !== "string" &&
      nextKind !== "number" &&
      nextKind !== "boolean" &&
      nextKind !== "null"
    ) {
      return;
    }
    setNumberError(null);
    if (nextKind === "number") {
      setNumberDraft("0");
    }
    onChange(defaultValueForKind(nextKind));
  };

  const handleNumberChange = (raw: string) => {
    setNumberDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === "") {
      setNumberError("Enter a valid finite number.");
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setNumberError("Enter a valid finite number.");
      return;
    }
    setNumberError(null);
    onChange(parsed);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Select
        value={kind === "preserved_json" ? "preserved_json" : kind}
        onValueChange={handleKindChange}
      >
        <SelectTrigger aria-label={`Mapping ${index + 1} literal type`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="string">String</SelectItem>
          <SelectItem value="number">Number</SelectItem>
          <SelectItem value="boolean">Boolean</SelectItem>
          <SelectItem value="null">Null</SelectItem>
          {kind === "preserved_json" ? (
            <SelectItem value="preserved_json" disabled>
              Preserved JSON value
            </SelectItem>
          ) : null}
        </SelectContent>
      </Select>

      {kind === "string" ? (
        <Input
          mono
          aria-label={`Mapping ${index + 1} value`}
          placeholder="Static string value"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : kind === "number" ? (
        <>
          <Input
            mono
            inputMode="decimal"
            aria-label={`Mapping ${index + 1} value`}
            placeholder="0"
            invalid={Boolean(numberError)}
            value={numberDraft}
            onChange={(e) => handleNumberChange(e.target.value)}
          />
          {numberError ? (
            <p
              role="alert"
              className="flex items-start gap-1 text-[12px] leading-[16px] text-[var(--error)]"
            >
              <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{numberError}</span>
            </p>
          ) : null}
        </>
      ) : kind === "boolean" ? (
        <Select
          value={value === true ? "true" : "false"}
          onValueChange={(next) => onChange(next === "true")}
        >
          <SelectTrigger aria-label={`Mapping ${index + 1} value`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="true">true</SelectItem>
            <SelectItem value="false">false</SelectItem>
          </SelectContent>
        </Select>
      ) : kind === "null" ? (
        <div
          aria-label={`Mapping ${index + 1} value`}
          className="flex h-8 items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]"
        >
          null
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <pre
            aria-label={`Mapping ${index + 1} preserved value`}
            className="max-h-28 overflow-auto rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 font-mono text-[12px] leading-[18px] text-[var(--text)]"
          >
            {JSON.stringify(value, null, 2)}
          </pre>
          <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
            Existing non-primitive JSON literal is preserved untouched. Change the literal type
            above only if you intend to replace it.
          </p>
        </div>
      )}
    </div>
  );
}

export function TransformForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  const cfg = node.config;
  const modeIssues = getFieldIssues(issues, "config.mode");
  const mappingsIssues = getFieldIssues(issues, "config.mappings");
  const mappings = Array.isArray(cfg.mappings) ? (cfg.mappings as MappingEntry[]) : [];

  const updateMappings = (next: MappingEntry[]) => {
    patchConfig({ mappings: next });
  };

  return (
    <div className="flex flex-col gap-3">
      <FieldRow
        htmlFor="cfg-tx-mode"
        label="Output mode"
        description="Replace creates a fresh object; Merge combines mappings onto input data."
        issues={modeIssues}
      >
        <Select
          value={cfg.mode === "merge" ? "merge" : "replace"}
          onValueChange={(mode) => patchConfig({ mode })}
        >
          <SelectTrigger id="cfg-tx-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="replace">Replace</SelectItem>
            <SelectItem value="merge">Merge</SelectItem>
          </SelectContent>
        </Select>
      </FieldRow>

      <FieldRow
        label="Field mappings"
        description="Declarative mapping only — no JavaScript or eval runs. Expressions are evaluated during workflow execution or simulation."
        issues={mappingsIssues}
      >
        <div className="flex flex-col gap-2">
          {mappings.length === 0 ? (
            <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
              No field mappings defined yet.
            </p>
          ) : (
            mappings.map((mapping, index) => {
              const rowIssues = getFieldIssues(issues, `config.mappings.${index}`);
              const updateRow = (patch: Partial<MappingEntry>) => {
                updateMappings(
                  mappings.map((item, i) => (i === index ? { ...item, ...patch } : item)),
                );
              };

              return (
                <div
                  key={index}
                  className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                      Mapping {index + 1}
                    </span>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove mapping ${index + 1}`}
                      onClick={() => updateMappings(mappings.filter((_, i) => i !== index))}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </IconButton>
                  </div>

                  <Input
                    mono
                    aria-label={`Mapping ${index + 1} target key`}
                    placeholder="destinationKey"
                    maxLength={128}
                    invalid={rowIssues.some((i) => i.severity === "error")}
                    value={typeof mapping.targetKey === "string" ? mapping.targetKey : ""}
                    onChange={(e) => updateRow({ targetKey: e.target.value })}
                  />

                  <Select
                    value={mapping.valueType === "literal" ? "literal" : "template"}
                    onValueChange={(valueType) => {
                      const nextType = valueType === "literal" ? "literal" : "template";
                      updateRow({
                        valueType: nextType,
                        // Reset non-string values only when switching into template expressions.
                        ...(nextType === "template" && typeof mapping.value !== "string"
                          ? { value: "" }
                          : {}),
                      });
                    }}
                  >
                    <SelectTrigger aria-label={`Mapping ${index + 1} value type`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="template">Template expression</SelectItem>
                      <SelectItem value="literal">Literal value</SelectItem>
                    </SelectContent>
                  </Select>

                  {mapping.valueType === "literal" ? (
                    <LiteralValueEditor
                      index={index}
                      value={mapping.value}
                      onChange={(nextValue) => updateRow({ value: nextValue })}
                    />
                  ) : (
                    <Input
                      mono
                      aria-label={`Mapping ${index + 1} value`}
                      placeholder="{{trigger.body.id}}"
                      value={typeof mapping.value === "string" ? mapping.value : ""}
                      onChange={(e) => updateRow({ value: e.target.value })}
                    />
                  )}

                  {rowIssues.map((issue, idx) => (
                    <p
                      key={idx}
                      className="text-[12px] leading-[16px] text-[var(--error)]"
                    >
                      {issue.message}
                    </p>
                  ))}
                </div>
              );
            })
          )}

          <div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                updateMappings([
                  ...mappings,
                  { targetKey: "", valueType: "template", value: "" },
                ])
              }
            >
              <Plus aria-hidden="true" />
              <span>Add mapping</span>
            </Button>
          </div>
        </div>
      </FieldRow>
    </div>
  );
}
