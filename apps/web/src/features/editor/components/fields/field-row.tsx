import type { ValidationIssue } from "@flowforge/workflow-schema";
import { AlertTriangle, XCircle } from "lucide-react";
import type { ReactNode } from "react";

export interface FieldRowProps {
  htmlFor?: string;
  label: string;
  required?: boolean;
  description?: string;
  issues?: ValidationIssue[];
  localError?: string | null;
  children: ReactNode;
}

export function FieldRow({
  htmlFor,
  label,
  required = false,
  description,
  issues = [],
  localError,
  children,
}: FieldRowProps) {
  const errorMessages = [
    ...(localError ? [localError] : []),
    ...issues.filter((i) => i.severity === "error").map((i) => i.message),
  ];
  const warningMessages = issues.filter((i) => i.severity === "warning").map((i) => i.message);

  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={htmlFor}
        className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
      >
        {label}
        {required ? (
          <span className="ml-0.5 text-[var(--error)]" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      {children}
      {errorMessages.map((message, index) => (
        <p
          key={`err-${index}`}
          role="alert"
          className="flex items-start gap-1 text-[12px] leading-[16px] text-[var(--error)]"
        >
          <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{message}</span>
        </p>
      ))}
      {errorMessages.length === 0 &&
        warningMessages.map((message, index) => (
          <p
            key={`warn-${index}`}
            className="flex items-start gap-1 text-[12px] leading-[16px] text-[var(--warning)]"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{message}</span>
          </p>
        ))}
      {description ? (
        <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">{description}</p>
      ) : null}
    </div>
  );
}
