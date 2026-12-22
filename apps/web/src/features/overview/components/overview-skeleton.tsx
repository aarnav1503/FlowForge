import { cn } from "@/lib/utils";

export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-[4px] bg-[var(--surface-hover)]", className)}
    />
  );
}

export function OverviewRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-label="Loading rows" className="divide-y divide-[var(--border)]">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex h-12 items-center gap-4 px-4">
          <SkeletonBlock className="h-4 w-40 max-w-[40%]" />
          <SkeletonBlock className="h-5 w-20" />
          <SkeletonBlock className="ml-auto h-4 w-24" />
        </div>
      ))}
    </div>
  );
}
