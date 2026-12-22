import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

const iconButtonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        ghost:
          "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]",
        secondary:
          "border border-[var(--border-control)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-control)] hover:bg-[var(--surface-hover)]",
        sidebar:
          "bg-transparent text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-raised)] hover:text-white focus-visible:outline-[var(--sidebar-focus)]",
      },
      size: {
        default: "size-8",
        sm: "size-7",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "default",
    },
  },
);

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label">,
    VariantProps<typeof iconButtonVariants> {
  "aria-label": string;
  tooltip?: string;
  tooltipSide?: "top" | "right" | "bottom" | "left";
}

export function IconButton({
  className,
  variant,
  size,
  tooltip,
  tooltipSide = "top",
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type={props.type ?? "button"}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    />
  );

  if (!tooltip) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side={tooltipSide}>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
