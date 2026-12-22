import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Info,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

const STATUS_STYLES: Record<StatusTone, { classes: string; icon: LucideIcon }> = {
  success: {
    classes: "border-[var(--success-border)] bg-[var(--success-subtle)] text-[var(--success)]",
    icon: CheckCircle2,
  },
  warning: {
    classes: "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]",
    icon: AlertTriangle,
  },
  error: {
    classes: "border-[var(--error-border)] bg-[var(--error-subtle)] text-[var(--error)]",
    icon: XCircle,
  },
  info: {
    classes: "border-[var(--information-border)] bg-[var(--information-subtle)] text-[var(--information)]",
    icon: Info,
  },
  neutral: {
    classes: "border-[var(--border)] bg-[var(--bg)] text-[var(--text-secondary)]",
    icon: CircleDashed,
  },
};

export interface StatusBadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  tone: StatusTone;
  label: string;
  icon?: LucideIcon;
}

/**
 * Semantic status indicator. Always combines colour, icon, and explicit text label.
 */
export function StatusBadge({ tone, label, icon, className, ...props }: StatusBadgeProps) {
  const config = STATUS_STYLES[tone];
  const Icon = icon ?? config.icon;

  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap",
        config.classes,
        className,
      )}
      {...props}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
