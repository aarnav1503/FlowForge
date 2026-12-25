import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isUnauthenticatedError } from "@/lib/api-client";
import { onSessionEnd } from "@/lib/session-events";
import {
  FAILED_ATTENTION_LIMIT,
  fetchFailedAttentionExecutions,
  fetchOverviewExecutions,
  fetchOverviewWorkflows,
} from "./overview-api";
import type {
  AsyncSectionState,
  ExecutionListResponse,
  ExecutionSummary,
  WorkflowListResponse,
} from "./types";

interface OverviewCacheEntry {
  workflows: AsyncSectionState<WorkflowListResponse>;
  executions: AsyncSectionState<ExecutionListResponse>;
  failedExecutions: AsyncSectionState<ExecutionSummary[]>;
  lastUpdatedAt: string | null;
}

const overviewCache = new Map<string, OverviewCacheEntry>();

export function clearOverviewCache(): void {
  overviewCache.clear();
}

onSessionEnd(clearOverviewCache);

function toError(reason: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  return new Error("An unexpected error occurred while loading data.");
}

function isAbortError(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === "AbortError";
}

export interface UseOverviewDataResult {
  workflows: AsyncSectionState<WorkflowListResponse>;
  executions: AsyncSectionState<ExecutionListResponse>;
  failedExecutions: AsyncSectionState<ExecutionSummary[]>;
  workflowNameById: Map<string, string>;
  isRefreshing: boolean;
  isAllUnauthenticated: boolean;
  lastUpdatedAt: string | null;
  refresh: () => void;
  retryWorkflows: () => void;
  retryExecutions: () => void;
}

export function useOverviewData(workspaceId?: string): UseOverviewDataResult {
  const cacheKey = workspaceId ?? "__default__";
  const initialCache = overviewCache.get(cacheKey);

  const [workflows, setWorkflows] = useState<AsyncSectionState<WorkflowListResponse>>(
    () => initialCache?.workflows ?? { status: "loading" },
  );
  const [executions, setExecutions] = useState<AsyncSectionState<ExecutionListResponse>>(
    () => initialCache?.executions ?? { status: "loading" },
  );
  const [failedExecutions, setFailedExecutions] = useState<AsyncSectionState<ExecutionSummary[]>>(
    () => initialCache?.failedExecutions ?? { status: "loading" },
  );
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(
    () => initialCache?.lastUpdatedAt ?? null,
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const persistCache = useCallback(
    (entry: OverviewCacheEntry) => {
      overviewCache.set(cacheKey, entry);
    },
    [cacheKey],
  );

  const loadAll = useCallback(
    async (options: { preserveExisting?: boolean } = {}) => {
      if (inFlightRef.current && options.preserveExisting) {
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      inFlightRef.current = true;

      if (options.preserveExisting) {
        setIsRefreshing(true);
      } else {
        setWorkflows({ status: "loading" });
        setExecutions({ status: "loading" });
        setFailedExecutions({ status: "loading" });
      }

      const [workflowsResult, executionsResult] = await Promise.allSettled([
        fetchOverviewWorkflows({ signal: controller.signal, workspaceId }),
        fetchOverviewExecutions({ signal: controller.signal, workspaceId }),
      ]);

      if (controller.signal.aborted) {
        return;
      }

      let nextWorkflows: AsyncSectionState<WorkflowListResponse>;
      if (workflowsResult.status === "fulfilled") {
        nextWorkflows = { status: "success", data: workflowsResult.value };
      } else if (isAbortError(workflowsResult.reason)) {
        return;
      } else {
        const error = toError(workflowsResult.reason);
        nextWorkflows = { status: "error", error, unauthenticated: isUnauthenticatedError(error) };
      }

      let nextExecutions: AsyncSectionState<ExecutionListResponse>;
      let nextFailed: AsyncSectionState<ExecutionSummary[]>;

      if (executionsResult.status === "fulfilled") {
        const execData = executionsResult.value;
        nextExecutions = { status: "success", data: execData };

        if (!execData.pageInfo.hasMore) {
          // We already have the complete execution list — avoid a redundant API call.
          nextFailed = {
            status: "success",
            data: execData.items
              .filter((item) => item.status === "FAILED")
              .slice(0, FAILED_ATTENTION_LIMIT),
          };
        } else {
          try {
            const failedResponse = await fetchFailedAttentionExecutions({
              signal: controller.signal,
              workspaceId,
            });
            if (controller.signal.aborted) {
              return;
            }
            nextFailed = { status: "success", data: failedResponse.items };
          } catch (reason) {
            if (controller.signal.aborted || isAbortError(reason)) {
              return;
            }
            const error = toError(reason);
            nextFailed = { status: "error", error, unauthenticated: isUnauthenticatedError(error) };
          }
        }
      } else if (isAbortError(executionsResult.reason)) {
        return;
      } else {
        const error = toError(executionsResult.reason);
        const failureState: AsyncSectionState<never> = {
          status: "error",
          error,
          unauthenticated: isUnauthenticatedError(error),
        };
        nextExecutions = failureState;
        nextFailed = failureState;
      }

      const timestamp = new Date().toISOString();
      setWorkflows(nextWorkflows);
      setExecutions(nextExecutions);
      setFailedExecutions(nextFailed);
      setLastUpdatedAt(timestamp);
      setIsRefreshing(false);
      inFlightRef.current = false;

      persistCache({
        workflows: nextWorkflows,
        executions: nextExecutions,
        failedExecutions: nextFailed,
        lastUpdatedAt: timestamp,
      });
    },
    [persistCache, workspaceId],
  );

  const retryWorkflows = useCallback(async () => {
    setWorkflows({ status: "loading" });
    try {
      const data = await fetchOverviewWorkflows({ workspaceId });
      setWorkflows({ status: "success", data });
      setLastUpdatedAt(new Date().toISOString());
    } catch (reason) {
      const error = toError(reason);
      setWorkflows({ status: "error", error, unauthenticated: isUnauthenticatedError(error) });
    }
  }, [workspaceId]);

  const retryExecutions = useCallback(async () => {
    setExecutions({ status: "loading" });
    setFailedExecutions({ status: "loading" });
    try {
      const data = await fetchOverviewExecutions({ workspaceId });
      setExecutions({ status: "success", data });

      if (!data.pageInfo.hasMore) {
        setFailedExecutions({
          status: "success",
          data: data.items
            .filter((item) => item.status === "FAILED")
            .slice(0, FAILED_ATTENTION_LIMIT),
        });
      } else {
        const failed = await fetchFailedAttentionExecutions({ workspaceId });
        setFailedExecutions({ status: "success", data: failed.items });
      }
      setLastUpdatedAt(new Date().toISOString());
    } catch (reason) {
      const error = toError(reason);
      const failureState: AsyncSectionState<never> = {
        status: "error",
        error,
        unauthenticated: isUnauthenticatedError(error),
      };
      setExecutions(failureState);
      setFailedExecutions(failureState);
    }
  }, [workspaceId]);

  useEffect(() => {
    const hasCached = overviewCache.has(cacheKey);
    void loadAll({ preserveExisting: hasCached });

    return () => {
      abortRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [cacheKey, loadAll]);

  const refresh = useCallback(() => {
    void loadAll({ preserveExisting: true });
  }, [loadAll]);

  const workflowNameById = useMemo(() => {
    const map = new Map<string, string>();
    if (workflows.status === "success") {
      for (const workflow of workflows.data.items) {
        map.set(workflow.id, workflow.name);
      }
    }
    return map;
  }, [workflows]);

  const isAllUnauthenticated =
    workflows.status === "error" &&
    workflows.unauthenticated &&
    executions.status === "error" &&
    executions.unauthenticated;

  return {
    workflows,
    executions,
    failedExecutions,
    workflowNameById,
    isRefreshing,
    isAllUnauthenticated,
    lastUpdatedAt,
    refresh,
    retryWorkflows,
    retryExecutions,
  };
}
