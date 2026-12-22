import { forwardRef, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean;
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, mono = false, invalid = false, rows = 3, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || props["aria-invalid"]}
      className={cn(
        "min-h-[80px] w-full resize-y rounded-[6px] border border-[var(--border-control)] bg-[var(--surface)] px-2.5 py-2 text-[13px] leading-[20px] text-[var(--text)] transition-colors placeholder:text-[var(--text-secondary)] focus-visible:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:bg-[var(--surface-hover)] disabled:opacity-60",
        mono && "font-mono text-[12px] leading-[18px]",
        invalid && "border-[var(--error)] focus-visible:border-[var(--error)] focus-visible:outline-[var(--error)]",
        className,
      )}
      {...props}
    />
  );
});
