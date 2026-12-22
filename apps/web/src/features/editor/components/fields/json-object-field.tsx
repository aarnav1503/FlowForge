import type { ValidationIssue } from "@flowforge/workflow-schema";
import { useEffect, useState } from "react";
import { Textarea } from "@/components/ui";
import { FieldRow } from "./field-row";

export interface JsonObjectFieldProps {
  id: string;
  label: string;
  value: unknown;
  description?: string;
  issues?: ValidationIssue[];
  rows?: number;
  onChangeObject: (next: Record<string, unknown>) => void;
}

export function JsonObjectField({
  id,
  label,
  value,
  description,
  issues = [],
  rows = 4,
  onChangeObject,
}: JsonObjectFieldProps) {
  const [text, setText] = useState(() => JSON.stringify(value ?? {}, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    setText(JSON.stringify(value ?? {}, null, 2));
    setParseError(null);
  }, [value]);

  const commitIfValid = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setParseError(null);
      onChangeObject({});
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setParseError("Value must be a JSON object.");
        return;
      }
      setParseError(null);
      onChangeObject(parsed as Record<string, unknown>);
    } catch {
      setParseError("Invalid JSON syntax.");
    }
  };

  return (
    <FieldRow
      htmlFor={id}
      label={label}
      description={description}
      issues={issues}
      localError={parseError}
    >
      <Textarea
        id={id}
        mono
        rows={rows}
        value={text}
        invalid={Boolean(parseError) || issues.some((i) => i.severity === "error")}
        onChange={(event) => {
          setText(event.target.value);
          if (parseError) setParseError(null);
        }}
        onBlur={() => commitIfValid(text)}
      />
    </FieldRow>
  );
}
