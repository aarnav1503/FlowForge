import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, isForbiddenError, isUnauthenticatedError } from "@/lib/api-client";
import type { WorkflowDetail } from "@/features/workflows/types";
import {
  createDraftWorkflowFromProposal,
  generateWorkflowProposal,
} from "./ai-builder-api";
import {
  AI_GENERATION_LIMITS,
  type AiGenerationFailure,
  type AiGenerationPhase,
  type AiWorkflowProposalDto,
  type PreferredTriggerType,
  type ProposalValidationSummary,
} from "./types";

function extractInvalidProposalDetails(details: unknown): {
  validation?: ProposalValidationSummary;
  schemaIssues?: Array<{ path: string; message: string }>;
} {
  if (!details || typeof details !== "object") return {};
  const record = details as Record<string, unknown>;
  const out: {
    validation?: ProposalValidationSummary;
    schemaIssues?: Array<{ path: string; message: string }>;
  } = {};

  if (record.validation && typeof record.validation === "object") {
    const val = record.validation as Record<string, unknown>;
    out.validation = {
      valid: Boolean(val.valid),
      errors: Array.isArray(val.errors) ? (val.errors as ProposalValidationSummary["errors"]) : [],
      warnings: Array.isArray(val.warnings)
        ? (val.warnings as ProposalValidationSummary["warnings"])
        : [],
    };
  }
  if (Array.isArray(record.issues)) {
    out.schemaIssues = record.issues
      .filter((item): item is { path: string; message: string } => {
        if (!item || typeof item !== "object") return false;
        const entry = item as Record<string, unknown>;
        return typeof entry.path === "string" && typeof entry.message === "string";
      })
      .map((item) => ({ path: item.path, message: item.message }));
  }
  return out;
}

function classifyFailure(error: unknown, description: string): AiGenerationFailure {
  const snippet = description.trim().slice(0, 80);

  if (isUnauthenticatedError(error)) {
    return {
      phase: "error",
      code: "UNAUTHORIZED",
      title: "Authentication required",
      message: "Sign in is required to generate workflows with AI.",
      promptSnippet: snippet,
    };
  }

  if (isForbiddenError(error)) {
    return {
      phase: "error",
      code: "FORBIDDEN",
      title: "Permission denied",
      message: "Generating workflows requires the EDITOR role in this workspace.",
      promptSnippet: snippet,
    };
  }

  if (error instanceof ApiError) {
    if (error.code === "AI_NOT_CONFIGURED" || error.code === "AI_UNAVAILABLE") {
      return {
        phase: "provider_unavailable",
        code: error.code,
        title:
          error.code === "AI_NOT_CONFIGURED"
            ? "AI provider not configured"
            : "AI provider unavailable",
        message: error.message,
        promptSnippet: snippet,
      };
    }

    if (error.code === "AI_INVALID_PROPOSAL") {
      const parsedDetails = extractInvalidProposalDetails(error.details);
      return {
        phase: "invalid_proposal",
        code: error.code,
        title: "Generated workflow failed validation",
        message: error.message,
        promptSnippet: snippet,
        ...parsedDetails,
      };
    }

    if (error.code === "AI_RATE_LIMITED" || error.status === 429) {
      return {
        phase: "error",
        code: error.code,
        title: "Rate limit reached",
        message: error.message,
        promptSnippet: snippet,
      };
    }

    if (error.code === "AI_TIMEOUT" || error.status === 504) {
      return {
        phase: "error",
        code: error.code,
        title: "Generation timed out",
        message: error.message || "The AI provider did not respond in time.",
        promptSnippet: snippet,
      };
    }

    return {
      phase: "error",
      code: error.code,
      title: "Generation failed",
      message: error.message,
      promptSnippet: snippet,
    };
  }

  if (error instanceof DOMException && error.name === "AbortError") {
    return {
      phase: "error",
      code: "REQUEST_ABORTED",
      title: "Request cancelled",
      message: "The client stopped waiting for the generation response.",
      promptSnippet: snippet,
    };
  }

  return {
    phase: "error",
    code: "NETWORK_ERROR",
    title: "Network error",
    message: "Unable to reach the FlowForge API. Check your connection and try again.",
    promptSnippet: snippet,
  };
}

export interface DescriptionValidation {
  valid: boolean;
  length: number;
  error: string | null;
}

export function validatePromptDescription(raw: string): DescriptionValidation {
  const trimmed = raw.trim();
  const length = trimmed.length;
  if (length === 0) {
    return { valid: false, length, error: null };
  }
  if (length < AI_GENERATION_LIMITS.minDescriptionLength) {
    return {
      valid: false,
      length,
      error: `Describe your automation in at least ${AI_GENERATION_LIMITS.minDescriptionLength} characters.`,
    };
  }
  if (length > AI_GENERATION_LIMITS.maxDescriptionLength) {
    return {
      valid: false,
      length,
      error: `Description must not exceed ${AI_GENERATION_LIMITS.maxDescriptionLength.toLocaleString()} characters.`,
    };
  }
  return { valid: true, length, error: null };
}

export interface UseAiBuilderResult {
  description: string;
  setDescription: (value: string) => void;
  descriptionValidation: DescriptionValidation;

  clarifications: string[];
  addClarification: (text: string) => void;
  removeClarification: (index: number) => void;

  preferredTriggerType: PreferredTriggerType;
  setPreferredTriggerType: (value: PreferredTriggerType) => void;

  phase: AiGenerationPhase;
  isGenerating: boolean;
  proposal: AiWorkflowProposalDto | null;
  proposalIsStale: boolean;
  failure: AiGenerationFailure | null;

  generate: () => Promise<AiWorkflowProposalDto | null>;
  clearError: () => void;

  isTransferring: boolean;
  transferError: string | null;
  transferToEditor: (customName?: string) => Promise<WorkflowDetail | null>;
}

export function useAiBuilder(workspaceId?: string): UseAiBuilderResult {
  const [description, setDescription] = useState("");
  const [clarifications, setClarifications] = useState<string[]>([]);
  const [preferredTriggerType, setPreferredTriggerType] =
    useState<PreferredTriggerType>("auto");

  const [phase, setPhase] = useState<AiGenerationPhase>("idle");
  const [proposal, setProposal] = useState<AiWorkflowProposalDto | null>(null);
  const [proposalIsStale, setProposalIsStale] = useState(false);
  const [failure, setFailure] = useState<AiGenerationFailure | null>(null);

  const [isTransferring, setIsTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const generatingRef = useRef(false);
  const transferringRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const descriptionValidation = useMemo(
    () => validatePromptDescription(description),
    [description],
  );

  const addClarification = useCallback((rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    setClarifications((prev) => {
      if (prev.length >= AI_GENERATION_LIMITS.maxClarifications) return prev;
      return [...prev, trimmed.slice(0, AI_GENERATION_LIMITS.maxClarificationLength)];
    });
  }, []);

  const removeClarification = useCallback((index: number) => {
    setClarifications((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const generate = useCallback(async (): Promise<AiWorkflowProposalDto | null> => {
    if (generatingRef.current) return null;
    if (!descriptionValidation.valid) return null;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    generatingRef.current = true;
    setPhase("generating");
    setFailure(null);
    setTransferError(null);

    try {
      const result = await generateWorkflowProposal(
        {
          description: description.trim(),
          clarifications,
          ...(preferredTriggerType !== "auto"
            ? { preferences: { preferredTriggerType } }
            : {}),
        },
        { workspaceId, signal: controller.signal },
      );

      if (controller.signal.aborted) return null;
      setProposal(result);
      setProposalIsStale(false);
      setPhase("completed");
      return result;
    } catch (err) {
      if (controller.signal.aborted) return null;
      const classified = classifyFailure(err, description);
      setFailure(classified);
      setPhase(classified.phase);
      // Preserve last successful proposal for comparison/recovery, clearly flagged as stale.
      setProposalIsStale((prev) => (proposal !== null ? true : prev));
      return null;
    } finally {
      generatingRef.current = false;
    }
  }, [clarifications, description, descriptionValidation.valid, preferredTriggerType, proposal, workspaceId]);

  const transferToEditor = useCallback(
    async (customName?: string): Promise<WorkflowDetail | null> => {
      if (!proposal || transferringRef.current) return null;

      transferringRef.current = true;
      setIsTransferring(true);
      setTransferError(null);

      try {
        return await createDraftWorkflowFromProposal(proposal, {
          name: customName,
          workspaceId,
        });
      } catch (err) {
        if (isUnauthenticatedError(err)) {
          setTransferError("Authentication is required to save a workflow draft.");
        } else if (isForbiddenError(err)) {
          setTransferError("You do not have permission to create workflows (requires EDITOR role).");
        } else if (err instanceof ApiError) {
          setTransferError(err.message);
        } else {
          setTransferError("Unable to create draft workflow. Please try again.");
        }
        return null;
      } finally {
        transferringRef.current = false;
        setIsTransferring(false);
      }
    },
    [proposal, workspaceId],
  );

  return {
    description,
    setDescription,
    descriptionValidation,
    clarifications,
    addClarification,
    removeClarification,
    preferredTriggerType,
    setPreferredTriggerType,
    phase,
    isGenerating: phase === "generating",
    proposal,
    proposalIsStale,
    failure,
    generate,
    clearError: () => {
      setFailure(null);
      setPhase(proposal ? "completed" : "idle");
    },
    isTransferring,
    transferError,
    transferToEditor,
  };
}
