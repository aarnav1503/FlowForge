import { SkeletonBlock } from "@/features/overview/components/overview-skeleton";

export function WorkflowsTableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading workflows"
      className="overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)]"
    >
      <div className="flex h-9 items-center gap-4 border-b border-[var(--border)] bg-[var(--bg)] px-4">
        <SkeletonBlock className="h-3.5 w-24" />
        <SkeletonBlock className="h-3.5 w-16" />
        <SkeletonBlock className="ml-auto h-3.5 w-16" />
      </div>
      <div className="divide-y divide-[var(--border)]">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="flex h-12 items-center gap-4 px-4">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <SkeletonBlock className="h-4 w-48 max-w-[60%]" />
              <SkeletonBlock className="h-3 w-64 max-w-[80%]" />
            </div>
            <SkeletonBlock className="h-5 w-16" />
            <SkeletonBlock className="hidden h-4 w-14 sm:block" />
            <SkeletonBlock className="hidden h-4 w-20 md:block" />
            <SkeletonBlock className="h-7 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}
