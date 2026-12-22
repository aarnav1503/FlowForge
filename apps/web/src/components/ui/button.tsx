import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[6px] text-[13px] leading-[20px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border border-[var(--accent)] bg-[var(--accent)] text-white shadow-[var(--shadow-control)] hover:border-[var(--accent-hover)] hover:bg-[var(--accent-hover)]",
        secondary:
          "border border-[var(--border-control)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-control)] hover:bg-[var(--surface-hover)]",
        ghost:
          "border border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]",
        destructive:
          "border border-[var(--error)] bg-[var(--error)] text-white shadow-[var(--shadow-control)] hover:brightness-95",
        default:
          "border border-[var(--accent)] bg-[var(--accent)] text-white shadow-[var(--shadow-control)] hover:border-[var(--accent-hover)] hover:bg-[var(--accent-hover)]",
        outline:
          "border border-[var(--border-control)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-control)] hover:bg-[var(--surface-hover)]",
      },
      size: {
        default: "h-8 px-3",
        sm: "h-7 px-2.5 text-[12px] leading-[16px]",
        lg: "h-9 px-4",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
