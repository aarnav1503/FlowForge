import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          "z-50 rounded-[6px] border border-[var(--sidebar-border)] bg-[var(--sidebar)] px-2.5 py-1.5 text-[12px] leading-[16px] font-medium text-white shadow-[var(--shadow-dialog)]",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
