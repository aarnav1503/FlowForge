import { Loader2, RefreshCw, X } from "lucide-react";
import { useMemo } from "react";
import {
  Button,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ExecutionLogDto, ExecutionLogLevel } from "../types";

export interface ExecutionLogsDrawerProps {
  logs: ExecutionLogDto[];
  hasMore: boolean;
  isLoading: boolean;
  error: string | null;
  levelFilter: ExecutionLogLevel | "ALL";
  onLevelFilterChange: (level: ExecutionLogLevel | "ALL") => void;
  nodeFilter: string;
  onNodeFilterChange: (nodeId: string) => void;
  availableNodeIds: string[];
  onLoadMore: () => void;
  onRefresh: () => void;
  onFocusNode: (nodeId: string) => void;
  onClose: () => void;
}

function levelClass(level: ExecutionLogLevel): string {
  switch (level) {
    case "ERROR":
      return "text-[var(--error)]";
    case "WARN":
      return "text-[var(--warning)]";
    case "DEBUG":
      return "text-[var(--text-secondary)]";
    default:
      return "text-[var(--information)]";
  }
}

export function ExecutionLogsDrawer({
  logs,
  hasMore,
  isLoading,
  error,
  levelFilter,
  onLevelFilterChange,
  nodeFilter,
  onNodeFilterChange,
  availableNodeIds,
  onLoadMore,
  onRefresh,
  onFocusNode,
  onClose,
}: ExecutionLogsDrawerProps) {
  const nodeOptions = useMemo(() => {
    const set = new Set(availableNodeIds);
    for (const log of logs) {
      if (log.nodeId) set.add(log.nodeId);
    }
    return [...set].sort();
  }, [availableNodeIds, logs]);

  return (
    <section
      aria-label="Production execution logs"
      className="flex max-h-[220px] flex-col border-t border-[var(--border)] bg-[var(--surface)]"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3 sm:px-4">
        <span className="truncate text-[12px] leading-[16px] font-medium text-[var(--text)]">
          Execution logs ({logs.length})
        </span>

        <div className="flex items-center gap-1.5">
          <Select
            value={levelFilter}
            onValueChange={(v) => onLevelFilterChange(v as ExecutionLogLevel | "ALL")}
          >
            <SelectTrigger aria-label="Filter log level" className="h-7 w-[104px] text-[12px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All levels</SelectItem>
              <SelectItem value="ERROR">ERROR</SelectItem>
              <SelectItem value="WARN">WARN</SelectItem>
              <SelectItem value="INFO">INFO</SelectItem>
              <SelectItem value="DEBUG">DEBUG</SelectItem>
            </SelectContent>
          </Select>

          {nodeOptions.length > 0 ? (
            <Select value={nodeFilter} onValueChange={onNodeFilterChange}>
              <SelectTrigger
                aria-label="Filter logs by node"
                className="hidden h-7 w-[144px] text-[12px] sm:inline-flex"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All nodes</SelectItem>
                {nodeOptions.map((id) => (
                  <SelectItem key={id} value={id}>
                    {id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}

          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Refresh execution logs"
            onClick={onRefresh}
            disabled={isLoading}
          >
            <RefreshCw className={cn("size-3.5", isLoading && "animate-spin")} aria-hidden="true" />
          </IconButton>

          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Close execution logs"
            onClick={onClose}
          >
            <X className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1.5">
        {error ? (
          <p role="alert" className="px-2 py-3 text-[12px] text-[var(--error)]">
            {error}
          </p>
        ) : logs.length === 0 ? (
          <p className="px-2 py-3 text-[12px] leading-[16px] text-[var(--text-secondary)]">
            {isLoading
              ? "Loading execution logs..."
              : "No production execution logs recorded for this selection."}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-[var(--border)]">
              {logs.map((log) => (
                <li
                  key={log.id}
                  className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-2 py-1.5 text-[12px] leading-[18px]"
                >
                  <span className="font-mono text-[var(--text-secondary)]">#{log.sequence}</span>
                  <time
                    dateTime={log.timestamp}
                    className="font-mono whitespace-nowrap text-[var(--text-secondary)]"
                  >
                    {formatTimestamp(log.timestamp)}
                  </time>
                  <span className={cn("font-mono font-semibold", levelClass(log.level))}>
                    {log.level}
                  </span>
                  {log.nodeId ? (
                    <button
                      type="button"
                      onClick={() => onFocusNode(log.nodeId!)}
                      className="cursor-pointer font-mono text-[var(--accent)] hover:underline"
                    >
                      {log.nodeId}
                    </button>
                  ) : null}
                  <span className="min-w-0 flex-1 break-words text-[var(--text)]">
                    {log.message}
                  </span>
                </li>
              ))}
            </ul>

            {hasMore ? (
              <div className="flex justify-center py-2">
                <Button size="sm" variant="secondary" onClick={onLoadMore} disabled={isLoading}>
                  {isLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                  <span>Load more logs</span>
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
