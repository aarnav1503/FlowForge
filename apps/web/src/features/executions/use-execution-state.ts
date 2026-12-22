import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasUnsafeObjectKeys } from "@flowforge/shared";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import {
  getSharedRealtimeClient,
  type ExecutionRealtimeClient,
} from "./execution-socket";
import {
  applyExecutionEventToDetail,
  mergeExecutionEvents,
  mergeExecutionLogs,
} from "./execution-trace-mapper";
import {
  cancelExecution,
  getExecutionById,
  getExecutionEvents,
  getExecutionLogs,
  listWorkflowExecutions,
  startWorkflowExecution,
} from "./executions-api";
import {
  isTerminalExecutionStatus,
  type ExecutionDetailDto,
  type ExecutionEventEnvelope,
  type ExecutionLogDto,
  type ExecutionLogLevel,
  type ExecutionStatus,
  type ExecutionSummaryDto,
  type RealtimeConnectionState,
} from "./types";

const FALLBACK_POLL_MS = 3000;
const REFRESH_DEBOUNCE_MS = 250;

export interface ParsedExecuteInputResult {
  valid: boolean;
  value?: Record<string, unknown>;
  error?: string;
}

export function validateExecuteTriggerInput(rawText: string): ParsedExecuteInputResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { valid: true, value: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    return { valid: false, error: "Trigger input must be valid JSON." };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, error: "Trigger input must be a JSON object." };
  }
  if (hasUnsafeObjectKeys(parsed)) {
    return { valid: false, error: "Trigger input contains forbidden prototype keys." };
  }
  return { valid: true, value: parsed as Record<string, unknown> };
}

export interface UseExecutionStateOptions {
  workflowId: string;
  enabled: boolean;
  initialExecutionId?: string;
  workspaceId?: string;
  realtimeClient?: ExecutionRealtimeClient;
}

export interface UseExecutionStateResult {
  // History
  history: ExecutionSummaryDto[];
  historyLoading: boolean;
  historyLoadingMore: boolean;
  historyHasMore: boolean;
  historyError: string | null;
  statusFilter: ExecutionStatus | "ALL";
  setStatusFilter: (status: ExecutionStatus | "ALL") => void;
  refreshHistory: () => void;
  loadMoreHistory: () => Promise<void>;

  // Selected execution
  activeExecution: ExecutionDetailDto | null;
  activeLoading: boolean;
  activeError: string | null;
  openExecution: (executionId: string) => Promise<ExecutionDetailDto | null>;
  refreshActiveExecution: () => Promise<void>;

  // Execute (manual live run)
  triggerInputText: string;
  setTriggerInputText: (text: string) => void;
  triggerInputValidation: ParsedExecuteInputResult;
  isStarting: boolean;
  startError: string | null;
  startLiveRun: () => Promise<ExecutionDetailDto | null>;

  // Cancel
  isCancelling: boolean;
  cancelError: string | null;
  cancelActiveExecution: () => Promise<void>;

  // Logs
  logs: ExecutionLogDto[];
  logsHasMore: boolean;
  logsLoading: boolean;
  logsError: string | null;
  logLevelFilter: ExecutionLogLevel | "ALL";
  setLogLevelFilter: (level: ExecutionLogLevel | "ALL") => void;
  logNodeFilter: string;
  setLogNodeFilter: (nodeId: string) => void;
  loadMoreLogs: () => Promise<void>;
  refreshLogs: () => Promise<void>;

  // Realtime
  events: ExecutionEventEnvelope[];
  connectionState: RealtimeConnectionState;
  subscribeError: string | null;
}

export function useExecutionState({
  workflowId,
  enabled,
  initialExecutionId,
  workspaceId,
  realtimeClient,
}: UseExecutionStateOptions): UseExecutionStateResult {
  const client = realtimeClient ?? getSharedRealtimeClient();

  const [history, setHistory] = useState<ExecutionSummaryDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ExecutionStatus | "ALL">("ALL");

  const [activeExecution, setActiveExecution] = useState<ExecutionDetailDto | null>(null);
  const [activeLoading, setActiveLoading] = useState(false);
  const [activeError, setActiveError] = useState<string | null>(null);

  const [triggerInputText, setTriggerInputText] = useState("{}");
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [logs, setLogs] = useState<ExecutionLogDto[]>([]);
  const [logsHasMore, setLogsHasMore] = useState(false);
  const [logsLastSeq, setLogsLastSeq] = useState(0);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logLevelFilter, setLogLevelFilter] = useState<ExecutionLogLevel | "ALL">("ALL");
  const [logNodeFilter, setLogNodeFilter] = useState("ALL");

  const [events, setEvents] = useState<ExecutionEventEnvelope[]>([]);
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>(() =>
    client.getState(),
  );
  const [subscribeError, setSubscribeError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const historySeqRef = useRef(0);
  const startingRef = useRef(false);
  const refreshTimerRef = useRef<number | null>(null);
  const fallbackPollRef = useRef<number | null>(null);
  const initialOpenedRef = useRef<string | undefined>(undefined);
  const activeExecutionIdRef = useRef<string | null>(null);
  activeExecutionIdRef.current = activeExecution?.id ?? null;

  const triggerInputValidation = useMemo(
    () => validateExecuteTriggerInput(triggerInputText),
    [triggerInputText],
  );

  // Track Socket.IO connection state whenever enabled.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    return client.onStateChange(setConnectionState);
  }, [client, enabled]);

  const loadHistoryPage = useCallback(
    async (cursor?: string, append = false, signal?: AbortSignal) => {
      const seq = ++historySeqRef.current;
      if (append) setHistoryLoadingMore(true);
      else setHistoryLoading(true);
      setHistoryError(null);

      try {
        const res = await listWorkflowExecutions(
          workflowId,
          {
            limit: 20,
            ...(statusFilter !== "ALL" ? { status: statusFilter } : {}),
            ...(cursor ? { cursor } : {}),
          },
          { workspaceId, signal },
        );
        if (signal?.aborted || seq !== historySeqRef.current) return;
        setHistory((prev) => {
          if (!append) return res.items;
          const byId = new Map(prev.map((item) => [item.id, item]));
          for (const item of res.items) byId.set(item.id, item);
          return [...byId.values()];
        });
        setHistoryHasMore(res.pageInfo.hasMore);
        setHistoryCursor(res.pageInfo.nextCursor);
      } catch (err) {
        if (signal?.aborted || seq !== historySeqRef.current) return;
        setHistoryError(
          err instanceof ApiError ? err.message : "Unable to load execution history.",
        );
      } finally {
        if (seq === historySeqRef.current) {
          setHistoryLoading(false);
          setHistoryLoadingMore(false);
        }
      }
    },
    [statusFilter, workflowId, workspaceId],
  );

  const loadLogs = useCallback(
    async (
      executionId: string,
      opts: { afterSeq?: number; append?: boolean; signal?: AbortSignal } = {},
    ) => {
      setLogsLoading(true);
      setLogsError(null);
      try {
        const res = await getExecutionLogs(
          executionId,
          {
            limit: 100,
            afterSeq: opts.afterSeq ?? 0,
            ...(logLevelFilter !== "ALL" ? { level: logLevelFilter } : {}),
            ...(logNodeFilter !== "ALL" ? { nodeId: logNodeFilter } : {}),
          },
          { workspaceId, signal: opts.signal },
        );
        if (opts.signal?.aborted || activeExecutionIdRef.current !== executionId) return;
        setLogs((prev) => (opts.append ? mergeExecutionLogs(prev, res.items) : mergeExecutionLogs([], res.items)));
        setLogsHasMore(res.pageInfo.hasMore);
        setLogsLastSeq(res.pageInfo.lastSequence);
      } catch (err) {
        if (opts.signal?.aborted || activeExecutionIdRef.current !== executionId) return;
        setLogsError(err instanceof ApiError ? err.message : "Unable to load execution logs.");
      } finally {
        if (activeExecutionIdRef.current === executionId) {
          setLogsLoading(false);
        }
      }
    },
    [logLevelFilter, logNodeFilter, workspaceId],
  );

  const drainMissedEvents = useCallback(
    async (executionId: string, fromSeq: number) => {
      let cursor = fromSeq;
      for (let page = 0; page < 10; page += 1) {
        if (activeExecutionIdRef.current !== executionId) return;
        try {
          const res = await getExecutionEvents(
            executionId,
            { afterSeq: cursor, limit: 200 },
            { workspaceId },
          );
          if (activeExecutionIdRef.current !== executionId) return;
          if (res.items.length > 0) {
            setEvents((prev) => mergeExecutionEvents(prev, res.items));
            setActiveExecution((prev) => {
              if (!prev || prev.id !== executionId) return prev;
              return res.items.reduce(applyExecutionEventToDetail, prev);
            });
            client.updateLastSeenSequence(executionId, res.pageInfo.lastSequence);
          }
          if (!res.pageInfo.hasMore || res.pageInfo.lastSequence <= cursor) {
            return;
          }
          cursor = res.pageInfo.lastSequence;
        } catch {
          return;
        }
      }
    },
    [client, workspaceId],
  );

  const openExecution = useCallback(
    async (executionId: string): Promise<ExecutionDetailDto | null> => {
      const seq = ++requestSeqRef.current;
      activeExecutionIdRef.current = executionId;
      setActiveLoading(true);
      setActiveError(null);
      setCancelError(null);
      setSubscribeError(null);
      setLogs([]);
      setLogsHasMore(false);
      setLogsLastSeq(0);
      setEvents([]);

      try {
        const [detail, logsRes, eventsRes] = await Promise.all([
          getExecutionById(executionId, { workspaceId }),
          getExecutionLogs(
            executionId,
            {
              limit: 100,
              afterSeq: 0,
              ...(logLevelFilter !== "ALL" ? { level: logLevelFilter } : {}),
              ...(logNodeFilter !== "ALL" ? { nodeId: logNodeFilter } : {}),
            },
            { workspaceId },
          ),
          getExecutionEvents(executionId, { afterSeq: 0, limit: 200 }, { workspaceId }),
        ]);

        if (seq !== requestSeqRef.current) return null;

        setActiveExecution(detail);
        setLogs(mergeExecutionLogs([], logsRes.items));
        setLogsHasMore(logsRes.pageInfo.hasMore);
        setLogsLastSeq(logsRes.pageInfo.lastSequence);
        setEvents(mergeExecutionEvents([], eventsRes.items));
        return detail;
      } catch (err) {
        if (seq !== requestSeqRef.current) return null;
        setActiveError(
          isUnauthenticatedError(err)
            ? "Authentication is required to inspect execution details."
            : isForbiddenError(err)
              ? "You do not have permission to view this execution."
              : err instanceof ApiError
                ? err.message
                : "Unable to load execution details.",
        );
        return null;
      } finally {
        if (seq === requestSeqRef.current) {
          setActiveLoading(false);
        }
      }
    },
    [logLevelFilter, logNodeFilter, workspaceId],
  );

  const refreshActiveExecution = useCallback(async () => {
    const id = activeExecutionIdRef.current;
    if (!id) return;
    const seq = requestSeqRef.current;
    try {
      const detail = await getExecutionById(id, { workspaceId });
      if (seq !== requestSeqRef.current || activeExecutionIdRef.current !== id) return;
      setActiveExecution((prev) => {
        if (!prev || prev.id !== id) return detail;
        return {
          ...detail,
          lastEventSequence: Math.max(prev.lastEventSequence ?? 0, detail.lastEventSequence ?? 0),
        };
      });
    } catch {
      // Keep last known good state on transient refresh errors.
    }
  }, [workspaceId]);

  const scheduleDetailAndLogRefresh = useCallback(
    (executionId: string) => {
      if (refreshTimerRef.current !== null) return;
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        if (activeExecutionIdRef.current !== executionId) return;
        void refreshActiveExecution();
        void loadLogs(executionId, { afterSeq: 0, append: false });
      }, REFRESH_DEBOUNCE_MS);
    },
    [loadLogs, refreshActiveExecution],
  );

  // Load history when enabled or filter changes.
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void loadHistoryPage(undefined, false, controller.signal);
    return () => controller.abort();
  }, [enabled, loadHistoryPage]);

  // Auto-open initialExecutionId (from URL query param ?executionId=...) once when entering Runs mode.
  useEffect(() => {
    if (!enabled || !initialExecutionId) return;
    if (initialOpenedRef.current === initialExecutionId) return;
    initialOpenedRef.current = initialExecutionId;
    void openExecution(initialExecutionId);
  }, [enabled, initialExecutionId, openExecution]);

  // Re-fetch logs when severity or node filter changes for the active execution.
  useEffect(() => {
    if (!enabled || !activeExecution?.id) return;
    const controller = new AbortController();
    void loadLogs(activeExecution.id, { afterSeq: 0, append: false, signal: controller.signal });
    return () => controller.abort();
  }, [activeExecution?.id, enabled, loadLogs, logLevelFilter, logNodeFilter]);

  // Subscribe to Socket.IO realtime events for the active non-terminal execution.
  const activeId = activeExecution?.id ?? null;
  const activeIsTerminal = activeExecution
    ? isTerminalExecutionStatus(activeExecution.status)
    : true;
  const activeLastSeq = activeExecution?.lastEventSequence ?? 0;

  useEffect(() => {
    if (!enabled || !activeId || activeIsTerminal) {
      return;
    }

    const unsubscribe = client.subscribeExecution(activeId, activeLastSeq, {
      onEvent: (event) => {
        if (activeExecutionIdRef.current !== activeId) return;
        setEvents((prev) => mergeExecutionEvents(prev, [event]));
        setActiveExecution((prev) => {
          if (!prev || prev.id !== activeId) return prev;
          return applyExecutionEventToDetail(prev, event);
        });
        if (
          event.eventType === "EXECUTION_COMPLETED" ||
          event.eventType === "EXECUTION_FAILED" ||
          event.eventType === "EXECUTION_CANCELLED" ||
          event.eventType === "NODE_COMPLETED" ||
          event.eventType === "NODE_FAILED" ||
          event.eventType === "NODE_SKIPPED"
        ) {
          scheduleDetailAndLogRefresh(activeId);
        }
        if (
          event.eventType === "EXECUTION_COMPLETED" ||
          event.eventType === "EXECUTION_FAILED" ||
          event.eventType === "EXECUTION_CANCELLED"
        ) {
          void loadHistoryPage(undefined, false);
        }
      },
      onSubscribed: (ack) => {
        setSubscribeError(null);
        if (ack.hasMore) {
          void drainMissedEvents(activeId, activeLastSeq);
        }
      },
      onError: (reason) => {
        setSubscribeError(
          reason === "NOT_FOUND"
            ? "Realtime subscription denied or execution not found."
            : `Realtime subscription error (${reason}).`,
        );
      },
    });

    return () => {
      unsubscribe();
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
    // Intentionally keyed on activeId + terminal flag so live events do not re-subscribe every seq bump.
  }, [activeId, activeIsTerminal, client, enabled]);

  // Fallback detail refresh ONLY when realtime is unavailable/disconnected on a non-terminal run.
  useEffect(() => {
    if (fallbackPollRef.current !== null) {
      window.clearTimeout(fallbackPollRef.current);
      fallbackPollRef.current = null;
    }

    if (
      !enabled ||
      !activeId ||
      activeIsTerminal ||
      connectionState === "connected" ||
      connectionState === "connecting"
    ) {
      return;
    }

    let cancelled = false;
    const tick = async () => {
      if (cancelled || activeExecutionIdRef.current !== activeId) return;
      await refreshActiveExecution();
      await loadLogs(activeId, { afterSeq: 0, append: false });
      if (!cancelled) {
        fallbackPollRef.current = window.setTimeout(() => void tick(), FALLBACK_POLL_MS);
      }
    };

    fallbackPollRef.current = window.setTimeout(() => void tick(), FALLBACK_POLL_MS);

    return () => {
      cancelled = true;
      if (fallbackPollRef.current !== null) {
        window.clearTimeout(fallbackPollRef.current);
        fallbackPollRef.current = null;
      }
    };
  }, [activeId, activeIsTerminal, connectionState, enabled, loadLogs, refreshActiveExecution]);

  const startLiveRun = useCallback(async (): Promise<ExecutionDetailDto | null> => {
    if (startingRef.current) return null;
    if (!triggerInputValidation.valid || !triggerInputValidation.value) {
      setStartError(triggerInputValidation.error ?? "Fix trigger input JSON before executing.");
      return null;
    }

    startingRef.current = true;
    setIsStarting(true);
    setStartError(null);

    try {
      const created = await startWorkflowExecution(
        workflowId,
        {
          triggerInput: triggerInputValidation.value,
          triggerType: "MANUAL",
        },
        { workspaceId },
      );

      void loadHistoryPage(undefined, false);
      return await openExecution(created.executionId);
    } catch (err) {
      if (isUnauthenticatedError(err)) {
        setStartError("Authentication is required to start live executions.");
      } else if (isForbiddenError(err)) {
        setStartError("You do not have permission to execute workflows (requires EDITOR role).");
      } else if (err instanceof ApiError) {
        setStartError(err.message);
      } else {
        setStartError("Unable to start live execution.");
      }
      return null;
    } finally {
      startingRef.current = false;
      setIsStarting(false);
    }
  }, [loadHistoryPage, openExecution, triggerInputValidation, workflowId, workspaceId]);

  const cancelActiveExecution = useCallback(async () => {
    if (!activeExecution || isTerminalExecutionStatus(activeExecution.status)) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      await cancelExecution(activeExecution.id, { workspaceId });
      await refreshActiveExecution();
      void loadHistoryPage(undefined, false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setCancelError("Execution already reached a terminal state.");
        await refreshActiveExecution();
      } else if (isForbiddenError(err)) {
        setCancelError("You do not have permission to cancel executions (requires EDITOR role).");
      } else {
        setCancelError(err instanceof ApiError ? err.message : "Failed to cancel execution.");
      }
    } finally {
      setIsCancelling(false);
    }
  }, [activeExecution, loadHistoryPage, refreshActiveExecution, workspaceId]);

  const loadMoreHistory = useCallback(async () => {
    if (!historyCursor || historyLoadingMore) return;
    await loadHistoryPage(historyCursor, true);
  }, [historyCursor, historyLoadingMore, loadHistoryPage]);

  const loadMoreLogs = useCallback(async () => {
    if (!activeExecution?.id || !logsHasMore || logsLoading) return;
    await loadLogs(activeExecution.id, { afterSeq: logsLastSeq, append: true });
  }, [activeExecution?.id, loadLogs, logsHasMore, logsLastSeq, logsLoading]);

  const refreshLogs = useCallback(async () => {
    if (!activeExecution?.id) return;
    await loadLogs(activeExecution.id, { afterSeq: 0, append: false });
  }, [activeExecution?.id, loadLogs]);

  return {
    history,
    historyLoading,
    historyLoadingMore,
    historyHasMore,
    historyError,
    statusFilter,
    setStatusFilter,
    refreshHistory: () => void loadHistoryPage(undefined, false),
    loadMoreHistory,
    activeExecution,
    activeLoading,
    activeError,
    openExecution,
    refreshActiveExecution,
    triggerInputText,
    setTriggerInputText,
    triggerInputValidation,
    isStarting,
    startError,
    startLiveRun,
    isCancelling,
    cancelError,
    cancelActiveExecution,
    logs,
    logsHasMore,
    logsLoading,
    logsError,
    logLevelFilter,
    setLogLevelFilter,
    logNodeFilter,
    setLogNodeFilter,
    loadMoreLogs,
    refreshLogs,
    events,
    connectionState,
    subscribeError,
  };
}
