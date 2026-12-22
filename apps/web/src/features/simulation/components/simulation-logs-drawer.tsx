import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { IconButton, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { SimulationTraceEvent } from "../types";

type EventFilter = "all" | "errors" | "nodes" | "lifecycle";

export interface SimulationLogsDrawerProps {
  events: SimulationTraceEvent[];
  onFocusNode: (nodeId: string) => void;
  onClose: () => void;
}

function getEventToneClass(type: SimulationTraceEvent["type"]): string {
  if (type === "SIMULATION_FAILED" || type === "NODE_SIMULATION_FAILED") {
    return "text-[var(--error)]";
  }
  if (type === "NODE_SIMULATION_COMPLETED" || type === "SIMULATION_COMPLETED") {
    return "text-[var(--success)]";
  }
  if (type === "NODE_SIMULATION_SKIPPED" || type === "SIMULATION_CANCELLED") {
    return "text-[var(--text-secondary)]";
  }
  return "text-[var(--information)]";
}

export function SimulationLogsDrawer({ events, onFocusNode, onClose }: SimulationLogsDrawerProps) {
  const [filter, setFilter] = useState<EventFilter>("all");
  const [nodeFilter, setNodeFilter] = useState<string>("ALL");

  const nodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const event of events) {
      if (event.nodeId) set.add(event.nodeId);
    }
    return [...set].sort();
  }, [events]);

  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      if (nodeFilter !== "ALL" && event.nodeId !== nodeFilter) {
        return false;
      }
      if (filter === "errors") {
        return event.type === "SIMULATION_FAILED" || event.type === "NODE_SIMULATION_FAILED";
      }
      if (filter === "nodes") {
        return event.type.startsWith("NODE_SIMULATION_");
      }
      if (filter === "lifecycle") {
        return event.type.startsWith("SIMULATION_");
      }
      return true;
    });
  }, [events, filter, nodeFilter]);

  return (
    <section
      aria-label="Simulation trace logs"
      className="flex max-h-[210px] flex-col border-t border-[var(--border)] bg-[var(--surface)]"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12px] leading-[16px] font-medium text-[var(--text)]">
            Simulation trace ({filteredEvents.length}/{events.length})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Select value={filter} onValueChange={(v) => setFilter(v as EventFilter)}>
            <SelectTrigger aria-label="Filter trace event type" className="h-7 w-[112px] text-[12px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All events</SelectItem>
              <SelectItem value="errors">Errors only</SelectItem>
              <SelectItem value="nodes">Node events</SelectItem>
              <SelectItem value="lifecycle">Lifecycle</SelectItem>
            </SelectContent>
          </Select>

          {nodeIds.length > 0 ? (
            <Select value={nodeFilter} onValueChange={setNodeFilter}>
              <SelectTrigger aria-label="Filter trace by node" className="hidden h-7 w-[144px] text-[12px] sm:inline-flex">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All nodes</SelectItem>
                {nodeIds.map((id) => (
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
            aria-label="Close simulation trace logs"
            onClick={onClose}
          >
            <X className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1.5">
        {filteredEvents.length === 0 ? (
          <p className="px-2 py-3 text-[12px] leading-[16px] text-[var(--text-secondary)]">
            {events.length === 0
              ? "No simulation trace events yet. Run a simulation to populate trace logs."
              : "No trace events match the active filter."}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {filteredEvents.map((event) => (
              <li
                key={event.sequence}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 py-1.5 text-[12px] leading-[18px]"
              >
                <span className="font-mono text-[var(--text-secondary)]">
                  #{event.sequence}
                </span>
                <time
                  dateTime={event.timestamp}
                  className="font-mono whitespace-nowrap text-[var(--text-secondary)]"
                >
                  {formatTimestamp(event.timestamp)}
                </time>
                <span className={cn("font-mono font-medium", getEventToneClass(event.type))}>
                  {event.type}
                </span>
                {event.nodeId ? (
                  <button
                    type="button"
                    onClick={() => onFocusNode(event.nodeId!)}
                    className="cursor-pointer font-mono text-[var(--accent)] hover:underline"
                  >
                    {event.nodeId}
                  </button>
                ) : null}
                <span className="min-w-0 flex-1 break-words text-[var(--text)]">
                  {event.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
