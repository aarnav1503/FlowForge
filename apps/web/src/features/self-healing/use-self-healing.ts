import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import { diagnoseExecution, getExecutionWorkflowVersion } from "./self-healing-api";
import {
  SELF_HEALING_LIMITS,
  type DiagnosisErrorState,
  type DiagnosisPhase,
  type SelfHealingResponseDto,
  type WorkflowVersionDetailDto,
} from "./types";

function classifyDiagnosisError(error: unknown): DiagnosisErrorState {
  if (isUnauthenticatedError(error)) {
    return {
      phase: "error",
      code: "UNAUTHORIZED",
      title: "Authentication required",
      message: "Sign in is required to run execution diagnosis.",
    };
  }
  if (isForbiddenError(error)) {
    return {
      phase: "error",
      code: "FORBIDDEN",
      title: "Permission denied",
      message: "Diagnosing executions requires the EDITOR role in this workspace.",
    };
  }
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return {
        phase: "error",
        code: error.code || "EXECUTION_NOT_FOUND",
        title: "Execution not found",
        message: "The execution does not exist or is outside the active workspace.",
      };
    }
    if (error.status === 409 || error.code === "EXECUTION_NOT_ELIGIBLE") {
      return {
        phase: "not_eligible",
        code: error.code || "EXECUTION_NOT_ELIGIBLE",
        title: "Execution not eligible for diagnosis",
        message: error.message || "Only terminal FAILED or CANCELLED executions can be diagnosed.",
      };
    }
    if (
      error.status === 422 ||
      error.code === "AI_INVALID_DIAGNOSIS" ||
      error.code === "AI_INVALID_REPAIR_PROPOSAL"
    ) {
      return {
        phase: "invalid",
        code: error.code || "AI_INVALID_DIAGNOSIS",
        title:
          error.code === "AI_INVALID_REPAIR_PROPOSAL"
            ? "Invalid repair proposal"
            : "Invalid diagnosis output",
        message: error.message,
      };
    }
    if (error.status === 429 || error.code === "AI_RATE_LIMITED") {
      return {
        phase: "rate_limited",
        code: error.code || "AI_RATE_LIMITED",
        title: "Rate limit reached",
        message: error.message || "Too many diagnosis requests. Please wait before trying again.",
      };
    }
    if (
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504 ||
      error.code === "AI_NOT_CONFIGURED" ||
      error.code === "AI_UNAVAILABLE" ||
      error.code === "AI_TIMEOUT"
    ) {
      return {
        phase: "provider_unavailable",
        code: error.code || "AI_UNAVAILABLE",
        title:
          error.code === "AI_NOT_CONFIGURED"
            ? "AI provider not configured"
            : error.status === 504
              ? "Diagnosis timed out"
              : "AI provider unavailable",
        message: error.message,
      };
    }
    return {
      phase: "error",
      code: error.code,
      title: "Diagnosis failed",
      message: error.message,
    };
  }
  return {
    phase: "error",
    code: "NETWORK_ERROR",
    title: "Network error",
    message: "Unable to reach the FlowForge API. Please check your connection.",
  };
}

export interface UseSelfHealingResult {
  phase: DiagnosisPhase;
  isDiagnosing: boolean;
  result: SelfHealingResponseDto | null;
  resultIsPrevious: boolean;
  baselineVersion: WorkflowVersionDetailDto | null;
  baselineLoading: boolean;
  baselineError: string | null;
  error: DiagnosisErrorState | null;

  focusNodeId: string;
  setFocusNodeId: (value: string) => void;
  additionalContext: string;
  setAdditionalContext: (value: string) => void;
  includeRepairProposal: boolean;
  setIncludeRepairProposal: (value: boolean) => void;

  runDiagnosis: () => Promise<SelfHealingResponseDto | null>;
  dismissLocalView: () => void;
}

export function useSelfHealing(
  executionId: string,
  initialFocusNodeId = "",
  workspaceId?: string,
): UseSelfHealingResult {
  const [phase, setPhase] = useState<DiagnosisPhase>("idle");
  const [result, setResult] = useState<SelfHealingResponseDto | null>(null);
  const [resultIsPrevious, setResultIsPrevious] = useState(false);
  const [baselineVersion, setBaselineVersion] = useState<WorkflowVersionDetailDto | null>(null);
  const [baselineLoading, setBaselineLoading] = useState(false);
  const [baselineError, setBaselineError] = useState<string | null>(null);
  const [error, setError] = useState<DiagnosisErrorState | null>(null);

  const [focusNodeId, setFocusNodeId] = useState(initialFocusNodeId);
  const [additionalContext, setAdditionalContext] = useState("");
  const [includeRepairProposal, setIncludeRepairProposal] = useState(true);

  const diagnosingRef = useRef(false);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hasResultRef = useRef(false);
  hasResultRef.current = result !== null;

  useEffect(() => {
    setFocusNodeId(initialFocusNodeId);
  }, [initialFocusNodeId]);

  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  const fetchBaselineVersion = useCallback(
    async (workflowId: string, versionId: string, seq: number, signal: AbortSignal) => {
      setBaselineLoading(true);
      setBaselineError(null);
      try {
        const version = await getExecutionWorkflowVersion(workflowId, versionId, {
          workspaceId,
          signal,
        });
        if (signal.aborted || seq !== requestSeqRef.current) return;
        setBaselineVersion(version);
      } catch (err) {
        if (signal.aborted || seq !== requestSeqRef.current) return;
        setBaselineError(
          err instanceof ApiError
            ? err.message
            : "Unable to load the immutable workflow version snapshot for graph comparison.",
        );
      } finally {
        if (seq === requestSeqRef.current) {
          setBaselineLoading(false);
        }
      }
    },
    [workspaceId],
  );

  const runDiagnosis = useCallback(async (): Promise<SelfHealingResponseDto | null> => {
    if (!executionId || diagnosingRef.current) return null;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    diagnosingRef.current = true;
    setPhase("diagnosing");
    setError(null);

    try {
      const trimmedFocus = focusNodeId.trim();
      const trimmedContext = additionalContext
        .trim()
        .slice(0, SELF_HEALING_LIMITS.maxAdditionalContextLength);

      const response = await diagnoseExecution(
        executionId,
        {
          includeRepairProposal,
          ...(trimmedFocus ? { focusNodeId: trimmedFocus } : {}),
          ...(trimmedContext ? { additionalContext: trimmedContext } : {}),
        },
        { workspaceId, signal: controller.signal },
      );

      if (controller.signal.aborted || seq !== requestSeqRef.current) {
        return null;
      }

      setResult(response);
      setResultIsPrevious(false);
      setBaselineVersion(null);
      setBaselineError(null);

      if (response.resultState === "REPAIR_PROPOSED") {
        setPhase("completed");
      } else if (response.resultState === "NO_WORKFLOW_REPAIR_RECOMMENDED") {
        setPhase("no_repair");
      } else {
        setPhase("insufficient_evidence");
      }

      if (response.repairProposal) {
        void fetchBaselineVersion(
          response.workflowId,
          response.workflowVersionId,
          seq,
          controller.signal,
        );
      }

      return response;
    } catch (err) {
      if (controller.signal.aborted || seq !== requestSeqRef.current) {
        return null;
      }
      const classified = classifyDiagnosisError(err);
      setError(classified);
      setPhase(classified.phase);
      if (hasResultRef.current) {
        setResultIsPrevious(true);
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) {
        diagnosingRef.current = false;
      }
    }
  }, [additionalContext, executionId, fetchBaselineVersion, focusNodeId, includeRepairProposal, workspaceId]);

  const dismissLocalView = useCallback(() => {
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    setResult(null);
    setResultIsPrevious(false);
    setBaselineVersion(null);
    setBaselineError(null);
    setError(null);
    setPhase("idle");
  }, []);

  return {
    phase,
    isDiagnosing: phase === "diagnosing",
    result,
    resultIsPrevious,
    baselineVersion,
    baselineLoading,
    baselineError,
    error,
    focusNodeId,
    setFocusNodeId,
    additionalContext,
    setAdditionalContext,
    includeRepairProposal,
    setIncludeRepairProposal,
    runDiagnosis,
    dismissLocalView,
  };
}
