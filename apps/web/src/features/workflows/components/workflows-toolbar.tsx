import { Search, X } from "lucide-react";
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import type { WorkflowSortOption, WorkflowStatusFilter } from "../types";

const STATUS_FILTERS: Array<{ value: WorkflowStatusFilter; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "ACTIVE", label: "Active" },
  { value: "DRAFT", label: "Draft" },
  { value: "PAUSED", label: "Paused" },
  { value: "ARCHIVED", label: "Archived" },
];

export interface WorkflowsToolbarProps {
  searchInput: string;
  onSearchChange: (value: string) => void;
  statusFilter: WorkflowStatusFilter;
  onStatusFilterChange: (status: WorkflowStatusFilter) => void;
  sortBy: WorkflowSortOption;
  onSortChange: (sort: WorkflowSortOption) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
}

export function WorkflowsToolbar({
  searchInput,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortChange,
  onClearFilters,
  hasActiveFilters,
}: WorkflowsToolbarProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {/* Server-side name search */}
        <div className="relative w-full sm:max-w-[320px]">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--icon-muted)]"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchInput}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search workflows by name..."
            aria-label="Search workflows by name"
            className="pr-8 pl-8"
          />
          {searchInput ? (
            <div className="absolute top-1/2 right-0.5 -translate-y-1/2">
              <IconButton
                size="sm"
                variant="ghost"
                aria-label="Clear search"
                onClick={() => onSearchChange("")}
              >
                <X className="size-3.5" aria-hidden="true" />
              </IconButton>
            </div>
          ) : null}
        </div>

        {/* Sort selector */}
        <div className="flex items-center gap-2">
          <span className="ff-text-supporting shrink-0 text-[var(--text-secondary)]">Sort</span>
          <Select value={sortBy} onValueChange={(value) => onSortChange(value as WorkflowSortOption)}>
            <SelectTrigger aria-label="Sort workflows" className="w-full sm:w-[172px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="updated_desc">Recently updated</SelectItem>
              <SelectItem value="name_asc">Name (A–Z, page)</SelectItem>
              <SelectItem value="name_desc">Name (Z–A, page)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Status filter pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter by workflow status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {STATUS_FILTERS.map((filter) => {
            const active = statusFilter === filter.value;
            return (
              <button
                key={filter.value}
                type="button"
                aria-pressed={active}
                onClick={() => onStatusFilterChange(filter.value)}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center rounded-[6px] border px-2.5 text-[12px] leading-[16px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]",
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]",
                )}
              >
                {filter.label}
              </button>
            );
          })}
        </div>

        {hasActiveFilters ? (
          <Button variant="ghost" size="sm" onClick={onClearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
