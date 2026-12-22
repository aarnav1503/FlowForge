import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export interface LoadingStateProps {
  label?: string;
  description?: string;
  className?: string;
}

export function LoadingState({
  label = "Loading",
  description,
  className,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-start gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text)]",
        className,
      )}
    >
      <Loader2
        className="mt-0.5 size-4 shrink-0 animate-spin text-[var(--accent)]"
        aria-hidden="true"
      />
      <div className="flex flex-col gap-1">
        <p className="ff-text-section-title text-[var(--text)]">{label}</p>
        {description ? (
          <p className="ff-text-supporting text-[var(--text-secondary)]">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
