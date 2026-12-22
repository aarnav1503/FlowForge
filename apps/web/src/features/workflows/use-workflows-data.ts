import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import type {
  WorkflowListResponse,
  WorkflowSortOption,
  WorkflowStatusFilter,
  WorkflowSummary,
} from "./types";
import { listWorkflows } from "./workflows-api";

function toError(reason: unknown): Error {
  return reason instanceof Error
    ? reason
    : new Error("An unexpected error occurred while loading workflows.");
}

function isAbortError(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === "AbortError";
}

function sortWorkflows(items: WorkflowSummary[], sortBy: WorkflowSortOption): WorkflowSummary[] {
  const copy = [...items];
  copy.sort((a, b) => {
    if (sortBy === "name_asc") {
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      if (cmp !== 0) return cmp;
    } else if (sortBy === "name_desc") {
      const cmp = b.name.localeCompare(a.name, undefined, { sensitivity: "base" });
      if (cmp !== 0) return cmp;
    }
    const timeDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (timeDiff !== 0) return timeDiff;
    return b.id.localeCompare(a.id);
  });
  return copy;
}

export interface UseWorkflowsDataResult {
  items: WorkflowSummary[];
  sortedItems: WorkflowSummary[];
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
  isUnauthenticated: boolean;
  isForbidden: boolean;
  paginationError: Error | null;
  searchInput: string;
  appliedSearch: string;
  statusFilter: WorkflowStatusFilter;
  sortBy: WorkflowSortOption;
  pageNumber: number;
  hasPrevPage: boolean;
  hasNextPage: boolean;
  setSearchInput: (value: string) => void;
  setStatusFilter: (status: WorkflowStatusFilter) => void;
  setSortBy: (sort: WorkflowSortOption) => void;
  clearFilters: () => void;
  goNextPage: () => void;
  goPrevPage: () => void;
  refresh: () => void;
  retryPagination: () => void;
}

export function useWorkflowsData(workspaceId?: string): UseWorkflowsDataResult {
  const [searchInput, setSearchInputState] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [statusFilter, setStatusFilterState] = useState<WorkflowStatusFilter>("ALL");
  const [sortBy, setSortBy] = useState<WorkflowSortOption>("updated_desc");

  // Cursor stack: index 0 is always undefined (first page).
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);

  const [data, setData] = useState<WorkflowListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [paginationError, setPaginationError] = useState<Error | null>(null);
  const [pendingCursorAttempt, setPendingCursorAttempt] = useState<string | undefined>(undefined);
  const [refreshTick, setRefreshTick] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const hasLoadedDataRef = useRef(false);

  // Debounce server-side name search so typing doesn't spam requests.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === appliedSearch) {
      return;
    }
    const timer = window.setTimeout(() => {
      setAppliedSearch(trimmed);
      setCursorStack([undefined]);
      setPageIndex(0);
      setPaginationError(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, appliedSearch]);

  const activeCursor = cursorStack[pageIndex];

  const fetchPage = useCallback(
    async (cursor: string | undefined, isPagingAction: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsFetching(true);
      if (isPagingAction && hasLoadedDataRef.current) {
        setPaginationError(null);
      } else if (!hasLoadedDataRef.current) {
        setIsLoading(true);
        setError(null);
      } else {
        setError(null);
        setPaginationError(null);
      }

      try {
        const result = await listWorkflows({
          cursor,
          search: appliedSearch || undefined,
          status: statusFilter === "ALL" ? undefined : statusFilter,
          workspaceId,
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        hasLoadedDataRef.current = true;
        setData(result);
        setError(null);
        setPaginationError(null);
        setPendingCursorAttempt(undefined);
        setIsLoading(false);
        setIsFetching(false);
      } catch (reason) {
        if (controller.signal.aborted || isAbortError(reason)) {
          return;
        }
        const err = toError(reason);
        setIsLoading(false);
        setIsFetching(false);
        if (isPagingAction && hasLoadedDataRef.current && !isUnauthenticatedError(err)) {
          // Preserve currently loaded rows on pagination failure so user doesn't lose context.
          setPaginationError(err);
          setPendingCursorAttempt(cursor);
        } else {
          hasLoadedDataRef.current = false;
          setError(err);
          setData(null);
        }
      }
    },
    [appliedSearch, statusFilter, workspaceId],
  );

  useEffect(() => {
    void fetchPage(activeCursor, pageIndex > 0);
    return () => abortRef.current?.abort();
  }, [activeCursor, fetchPage, pageIndex, refreshTick]);

  const setSearchInput = useCallback((value: string) => {
    setSearchInputState(value);
  }, []);

  const setStatusFilter = useCallback((status: WorkflowStatusFilter) => {
    setStatusFilterState(status);
    setCursorStack([undefined]);
    setPageIndex(0);
    setPaginationError(null);
  }, []);

  const clearFilters = useCallback(() => {
    setSearchInputState("");
    setAppliedSearch("");
    setStatusFilterState("ALL");
    setCursorStack([undefined]);
    setPageIndex(0);
    setPaginationError(null);
  }, []);

  const goNextPage = useCallback(() => {
    const nextCursor = data?.pageInfo.nextCursor;
    if (!nextCursor || isFetching) {
      return;
    }
    setCursorStack((prev) => {
      const next = prev.slice(0, pageIndex + 1);
      next.push(nextCursor);
      return next;
    });
    setPageIndex((prev) => prev + 1);
  }, [data?.pageInfo.nextCursor, isFetching, pageIndex]);

  const goPrevPage = useCallback(() => {
    if (pageIndex === 0 || isFetching) {
      return;
    }
    setPaginationError(null);
    setPageIndex((prev) => Math.max(0, prev - 1));
  }, [isFetching, pageIndex]);

  const refresh = useCallback(() => {
    setPaginationError(null);
    setRefreshTick((t) => t + 1);
  }, []);

  const retryPagination = useCallback(() => {
    if (pendingCursorAttempt !== undefined) {
      void fetchPage(pendingCursorAttempt, true);
    } else {
      refresh();
    }
  }, [fetchPage, pendingCursorAttempt, refresh]);

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const sortedItems = useMemo(() => sortWorkflows(items, sortBy), [items, sortBy]);

  return {
    items,
    sortedItems,
    isLoading,
    isFetching,
    error,
    isUnauthenticated: isUnauthenticatedError(error),
    isForbidden: isForbiddenError(error),
    paginationError,
    searchInput,
    appliedSearch,
    statusFilter,
    sortBy,
    pageNumber: pageIndex + 1,
    hasPrevPage: pageIndex > 0,
    hasNextPage: Boolean(data?.pageInfo.hasMore && data?.pageInfo.nextCursor),
    setSearchInput,
    setStatusFilter,
    setSortBy,
    clearFilters,
    goNextPage,
    goPrevPage,
    refresh,
    retryPagination,
  };
}
