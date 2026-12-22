import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  meta?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  meta,
  className,
}: EmptyStateProps) {
  return (
    <section
      className={cn(
        "flex flex-col items-start gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-6",
        className,
      )}
    >
      <div className="flex size-10 items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--bg)] text-[var(--icon-muted)]">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <div className="flex max-w-[560px] flex-col gap-1">
        <h2 className="ff-text-section-title text-[var(--text)]">{title}</h2>
        <p className="ff-text-body text-[var(--text-secondary)]">{description}</p>
      </div>
      {meta ? <div className="flex flex-wrap items-center gap-2">{meta}</div> : null}
      {action ? <div className="flex flex-wrap items-center gap-2 pt-1">{action}</div> : null}
    </section>
  );
}
