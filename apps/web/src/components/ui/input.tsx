import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  mono?: boolean;
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, type = "text", mono = false, invalid = false, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      type={type}
      aria-invalid={invalid || props["aria-invalid"]}
      className={cn(
        "h-8 w-full rounded-[6px] border border-[var(--border-control)] bg-[var(--surface)] px-2.5 text-[13px] leading-[20px] text-[var(--text)] transition-colors placeholder:text-[var(--text-secondary)] focus-visible:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:bg-[var(--surface-hover)] disabled:opacity-60",
        mono && "font-mono text-[12px] leading-[18px]",
        invalid && "border-[var(--error)] focus-visible:border-[var(--error)] focus-visible:outline-[var(--error)]",
        className,
      )}
      {...props}
    />
  );
});
