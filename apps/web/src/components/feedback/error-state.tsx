import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ErrorStateProps {
  title: string;
  description: string;
  correlationId?: string;
  action?: ReactNode;
  className?: string;
}

export function ErrorState({
  title,
  description,
  correlationId,
  action,
  className,
}: ErrorStateProps) {
  return (
    <section
      role="alert"
      className={cn(
        "flex flex-col items-start gap-4 rounded-[8px] border border-[var(--error-border)] bg-[var(--surface)] p-6",
        className,
      )}
    >
      <div className="flex size-10 items-center justify-center rounded-[8px] border border-[var(--error-border)] bg-[var(--error-subtle)] text-[var(--error)]">
        <AlertCircle className="size-5" aria-hidden="true" />
      </div>
      <div className="flex max-w-[560px] flex-col gap-1">
        <h2 className="ff-text-section-title text-[var(--text)]">{title}</h2>
        <p className="ff-text-body text-[var(--text-secondary)]">{description}</p>
        {correlationId ? (
          <p className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
            Ref: {correlationId}
          </p>
        ) : null}
      </div>
      {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
    </section>
  );
}
