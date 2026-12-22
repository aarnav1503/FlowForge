import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasUnsafeObjectKeys } from "@flowforge/shared";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import {
  cancelSimulation,
  getSimulationById,
  listWorkflowSimulations,
  listWorkflowVersions,
  startSimulation,
} from "./simulation-api";
import {
  isTerminalSimulationStatus,
  type SimulationHttpFixtureInput,
  type SimulationOptionsInput,
  type SimulationRunDetailDto,
  type SimulationRunSummaryDto,
  type WorkflowVersionSummary,
} from "./types";

const POLL_INTERVAL_MS = 1500;

export interface ParsedTriggerInputResult {
  valid: boolean;
  value?: Record<string, unknown>;
  error?: string;
}

export function validateTriggerInputJson(rawText: string): ParsedTriggerInputResult {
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

export interface FixtureDraft {
  enabled: boolean;
  status: number;
  bodyText: string;
}

export interface UseSimulationStateResult {
  versions: WorkflowVersionSummary[];
  versionsLoading: boolean;
  versionsError: string | null;
  selectedVersionId: string | undefined;
  setSelectedVersionId: (id: string | undefined) => void;

  triggerInputText: string;
  setTriggerInputText: (text: string) => void;
  triggerInputValidation: ParsedTriggerInputResult;

  fixturesByNodeId: Record<string, FixtureDraft>;
  updateFixtureDraft: (nodeId: string, patch: Partial<FixtureDraft>) => void;
  fixtureErrors: Record<string, string>;

  options: SimulationOptionsInput;
  setOptions: (patch: Partial<SimulationOptionsInput>) => void;

  activeRun: SimulationRunDetailDto | null;
  isStarting: boolean;
  isPolling: boolean;
  runError: string | null;
  clearRunError: () => void;

  history: SimulationRunSummaryDto[];
  historyLoading: boolean;
  historyError: string | null;
  refreshHistory: () => void;

  runSimulation: () => Promise<SimulationRunDetailDto | null>;
  openHistoricalRun: (simulationId: string) => Promise<void>;
  cancelActiveRun: () => Promise<void>;
  clearActiveRun: () => void;
}

export function useSimulationState(
  workflowId: string,
  enabled: boolean,
  workspaceId?: string,
): UseSimulationStateResult {
  const [versions, setVersions] = useState<WorkflowVersionSummary[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | undefined>(undefined);

  const [triggerInputText, setTriggerInputText] = useState("{}");
  const [fixturesByNodeId, setFixturesByNodeId] = useState<Record<string, FixtureDraft>>({});
  const [options, setOptionsState] = useState<SimulationOptionsInput>({
    failFast: false,
    strictExpressions: true,
  });

  const [activeRun, setActiveRun] = useState<SimulationRunDetailDto | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const [history, setHistory] = useState<SimulationRunSummaryDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const startingRef = useRef(false);
  const pollTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setIsPolling(false);
  }, []);

  const triggerInputValidation = useMemo(
    () => validateTriggerInputJson(triggerInputText),
    [triggerInputText],
  );

  const fixtureErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    for (const [nodeId, draft] of Object.entries(fixturesByNodeId)) {
      if (!draft.enabled) continue;
      if (!Number.isInteger(draft.status) || draft.status < 100 || draft.status > 599) {
        errors[nodeId] = "HTTP status must be an integer between 100 and 599.";
        continue;
      }
      const trimmed = draft.bodyText.trim();
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed) as unknown;
          if (hasUnsafeObjectKeys(parsed)) {
            errors[nodeId] = "Mock body contains forbidden prototype keys.";
          }
        } catch {
          errors[nodeId] = "Mock response body must be valid JSON.";
        }
      }
    }
    return errors;
  }, [fixturesByNodeId]);

  const loadVersions = useCallback(
    async (signal?: AbortSignal) => {
      setVersionsLoading(true);
      setVersionsError(null);
      try {
        const res = await listWorkflowVersions(workflowId, { workspaceId, signal });
        if (signal?.aborted) return;
        setVersions(res.items);
        setSelectedVersionId((current) => {
          if (current && res.items.some((v) => v.id === current)) return current;
          const active = res.items.find((v) => v.isActive);
          return active?.id ?? res.items[0]?.id;
        });
        setVersionsLoading(false);
      } catch (err) {
        if (signal?.aborted) return;
        setVersionsError(
          err instanceof ApiError ? err.message : "Unable to load saved workflow versions.",
        );
        setVersionsLoading(false);
      }
    },
    [workflowId, workspaceId],
  );

  const loadHistory = useCallback(
    async (signal?: AbortSignal) => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const res = await listWorkflowSimulations(workflowId, { workspaceId, signal });
        if (signal?.aborted) return;
        setHistory(res.items);
        setHistoryLoading(false);
      } catch (err) {
        if (signal?.aborted) return;
        setHistoryError(
          err instanceof ApiError ? err.message : "Unable to load simulation history.",
        );
        setHistoryLoading(false);
      }
    },
    [workflowId, workspaceId],
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const controller = new AbortController();
    void loadVersions(controller.signal);
    void loadHistory(controller.signal);
    return () => {
      controller.abort();
      stopPolling();
    };
  }, [enabled, loadHistory, loadVersions, stopPolling]);

  // Poll ONLY when an opened run is in a non-terminal state (VALIDATING / RUNNING).
  useEffect(() => {
    stopPolling();
    if (!enabled || !activeRun || isTerminalSimulationStatus(activeRun.status)) {
      return;
    }

    const seqAtStart = requestSeqRef.current;
    const runId = activeRun.id;
    let cancelled = false;
    setIsPolling(true);

    const poll = async () => {
      if (cancelled) return;
      try {
        const latest = await getSimulationById(runId, { workspaceId });
        if (cancelled || seqAtStart !== requestSeqRef.current) return;
        setActiveRun(latest);
        if (!isTerminalSimulationStatus(latest.status)) {
          pollTimerRef.current = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
        } else {
          stopPolling();
          void loadHistory();
        }
      } catch {
        if (!cancelled) {
          stopPolling();
        }
      }
    };

    pollTimerRef.current = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [activeRun, enabled, loadHistory, stopPolling, workspaceId]);

  const updateFixtureDraft = useCallback((nodeId: string, patch: Partial<FixtureDraft>) => {
    setFixturesByNodeId((prev) => {
      const current = prev[nodeId] ?? { enabled: false, status: 200, bodyText: "{}" };
      return {
        ...prev,
        [nodeId]: { ...current, ...patch },
      };
    });
  }, []);

  const setOptions = useCallback((patch: Partial<SimulationOptionsInput>) => {
    setOptionsState((prev) => ({ ...prev, ...patch }));
  }, []);

  const runSimulation = useCallback(async (): Promise<SimulationRunDetailDto | null> => {
    if (startingRef.current) {
      return null;
    }
    if (!triggerInputValidation.valid || !triggerInputValidation.value) {
      setRunError(triggerInputValidation.error ?? "Fix trigger input JSON before running.");
      return null;
    }
    if (Object.keys(fixtureErrors).length > 0) {
      setRunError("Fix invalid HTTP mock fixture values before running.");
      return null;
    }

    const httpFixtures: SimulationHttpFixtureInput[] = [];
    for (const [nodeId, draft] of Object.entries(fixturesByNodeId)) {
      if (!draft.enabled) continue;
      const trimmed = draft.bodyText.trim();
      httpFixtures.push({
        nodeId,
        status: draft.status,
        headers: {},
        body: trimmed ? JSON.parse(trimmed) : null,
      });
    }

    const seq = ++requestSeqRef.current;
    stopPolling();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    startingRef.current = true;
    setIsStarting(true);
    setRunError(null);
    setActiveRun(null);

    try {
      const result = await startSimulation(
        workflowId,
        {
          ...(selectedVersionId ? { workflowVersionId: selectedVersionId } : {}),
          triggerInput: triggerInputValidation.value,
          httpFixtures,
          options,
        },
        { workspaceId, signal: controller.signal },
      );

      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return null;
      }

      setActiveRun(result);
      void loadHistory();
      return result;
    } catch (error) {
      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return null;
      }
      if (isUnauthenticatedError(error)) {
        setRunError("Authentication is required to run simulations.");
      } else if (isForbiddenError(error)) {
        setRunError("You do not have permission to run simulations (requires EDITOR role).");
      } else if (error instanceof ApiError) {
        setRunError(error.message);
      } else {
        setRunError("Simulation request failed. Please try again.");
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) {
        startingRef.current = false;
        setIsStarting(false);
      }
    }
  }, [
    fixtureErrors,
    fixturesByNodeId,
    loadHistory,
    options,
    selectedVersionId,
    stopPolling,
    triggerInputValidation,
    workflowId,
    workspaceId,
  ]);

  const openHistoricalRun = useCallback(
    async (simulationId: string) => {
      const seq = ++requestSeqRef.current;
      stopPolling();
      setRunError(null);
      try {
        const detail = await getSimulationById(simulationId, { workspaceId });
        if (seq !== requestSeqRef.current) return;
        setActiveRun(detail);
      } catch (error) {
        if (seq !== requestSeqRef.current) return;
        setRunError(error instanceof ApiError ? error.message : "Failed to load simulation run.");
      }
    },
    [stopPolling, workspaceId],
  );

  const cancelActiveRun = useCallback(async () => {
    if (!activeRun || isTerminalSimulationStatus(activeRun.status)) return;
    try {
      await cancelSimulation(activeRun.id, { workspaceId });
      const latest = await getSimulationById(activeRun.id, { workspaceId });
      setActiveRun(latest);
      void loadHistory();
    } catch (error) {
      setRunError(error instanceof ApiError ? error.message : "Failed to cancel simulation.");
    }
  }, [activeRun, loadHistory, workspaceId]);

  const clearActiveRun = useCallback(() => {
    requestSeqRef.current += 1;
    stopPolling();
    setActiveRun(null);
    setRunError(null);
  }, [stopPolling]);

  return {
    versions,
    versionsLoading,
    versionsError,
    selectedVersionId,
    setSelectedVersionId,
    triggerInputText,
    setTriggerInputText,
    triggerInputValidation,
    fixturesByNodeId,
    updateFixtureDraft,
    fixtureErrors,
    options,
    setOptions,
    activeRun,
    isStarting,
    isPolling,
    runError,
    clearRunError: () => setRunError(null),
    history,
    historyLoading,
    historyError,
    refreshHistory: () => void loadHistory(),
    runSimulation,
    openHistoricalRun,
    cancelActiveRun,
    clearActiveRun,
  };
}
