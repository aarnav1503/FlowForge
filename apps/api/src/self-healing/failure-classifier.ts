import type { DeterministicClassificationDto } from "@flowforge/shared";

export interface FailureClassificationInput {
  errorCode: string | null;
  errorMessage: string | null;
  nodeStatus?: string | null;
  executionStatus?: string | null;
  skippedDueToUpstream?: boolean;
}

/**
 * Deterministic failure classifier executed BEFORE invoking the AI provider.
 * Reliable error codes and HTTP status codes take precedence over speculation.
 */
export function classifyFailureDeterministically(
  input: FailureClassificationInput,
): DeterministicClassificationDto {
  const code = (input.errorCode ?? "").toUpperCase();
  const msg = (input.errorMessage ?? "").toLowerCase();

  if (code === "WORKER_INTERRUPTED" || msg.includes("worker stopped unexpectedly")) {
    return {
      category: "EXECUTION_INTERRUPTED",
      confidence: "HIGH",
      isLikelyWorkflowFixable: false,
      rationale: "Execution was interrupted by a worker restart or termination, not a graph defect.",
    };
  }

  if (code === "HTTP_401" || /\b401\b/.test(msg) || msg.includes("unauthorized")) {
    return {
      category: "AUTHENTICATION_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: false,
      rationale: "Remote endpoint returned HTTP 401 (invalid or missing authentication credentials).",
    };
  }

  if (code === "HTTP_403" || /\b403\b/.test(msg) || msg.includes("forbidden")) {
    return {
      category: "AUTHORIZATION_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: false,
      rationale: "Remote endpoint returned HTTP 403 (credentials lack required permission).",
    };
  }

  if (code === "HTTP_429" || /\b429\b/.test(msg) || msg.includes("rate limit")) {
    return {
      category: "RATE_LIMITED",
      confidence: "HIGH",
      isLikelyWorkflowFixable: false,
      rationale: "Remote endpoint returned HTTP 429 rate limiting; review retry/backoff or upstream quota.",
    };
  }

  if (/^HTTP_5\d{2}$/.test(code) || /\b5\d{2}\b/.test(msg)) {
    return {
      category: "REMOTE_SERVER_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: false,
      rationale: `Remote endpoint returned server error (${code || "5xx"}).`,
    };
  }

  if (code.includes("TIMEOUT") || msg.includes("timed out") || msg.includes("timeout")) {
    return {
      category: "TIMEOUT",
      confidence: "HIGH",
      isLikelyWorkflowFixable: true,
      rationale: `Operation timed out (${code || "timeout"}); check endpoint latency or configured timeoutMs.`,
    };
  }

  if (
    code === "SSRF_BLOCKED" ||
    code === "HTTP_PROTOCOL_NOT_ALLOWED" ||
    code.includes("NETWORK") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("econnreset") ||
    msg.includes("dns")
  ) {
    return {
      category: "NETWORK_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: code === "HTTP_PROTOCOL_NOT_ALLOWED" || code === "SSRF_BLOCKED",
      rationale: `Network or destination security check failed (${code || "network error"}).`,
    };
  }

  if (code === "EXPRESSION_ERROR" || msg.includes("expression") || msg.includes("missing reference")) {
    return {
      category: "EXPRESSION_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: true,
      rationale: "Template expression resolution failed; likely fixable by correcting the expression path.",
    };
  }

  if (code.includes("CONDITION") || msg.includes("condition eval")) {
    return {
      category: "CONDITION_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: true,
      rationale: "Condition rule evaluation failed; inspect operator and operand types.",
    };
  }

  if (
    code === "FORBIDDEN_CONFIG_KEY" ||
    code.includes("MAPPING") ||
    code.includes("TRANSFORM")
  ) {
    return {
      category: "DATA_MAPPING_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: true,
      rationale: "Data mapping or transformation configuration is invalid.",
    };
  }

  if (
    code === "NODE_CONFIG_INVALID" ||
    code === "WORKFLOW_VALIDATION_FAILED" ||
    code === "DELAY_OUT_OF_RANGE" ||
    code === "INVALID_URL"
  ) {
    return {
      category: "CONFIGURATION_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: true,
      rationale: `Workflow or node configuration failed validation (${code}).`,
    };
  }

  if (code === "INVALID_INPUT" || msg.includes("invalid input")) {
    return {
      category: "INVALID_INPUT",
      confidence: "MEDIUM",
      isLikelyWorkflowFixable: true,
      rationale: "Trigger or upstream input did not match expected node requirements.",
    };
  }

  if (input.skippedDueToUpstream || code === "DEPENDENCY_FAILURE") {
    return {
      category: "DEPENDENCY_FAILURE",
      confidence: "MEDIUM",
      isLikelyWorkflowFixable: false,
      rationale: "Node failure was triggered by an upstream dependency failure.",
    };
  }

  if (code === "QUEUE_UNAVAILABLE") {
    return {
      category: "EXECUTION_INTERRUPTED",
      confidence: "HIGH",
      isLikelyWorkflowFixable: false,
      rationale: "Execution queue was unavailable during enqueue; infrastructure issue.",
    };
  }

  return {
    category: "UNKNOWN",
    confidence: "LOW",
    isLikelyWorkflowFixable: false,
    rationale: "Available execution evidence does not match a known deterministic failure category.",
  };
}
