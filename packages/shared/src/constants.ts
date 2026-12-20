export const APP_NAME = "FlowForge";
export const API_VERSION_PREFIX = "/api/v1";
export const CORRELATION_ID_HEADER = "x-correlation-id";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const NODE_ENVS = ["development", "test", "production"] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

/**
 * Approved Phase 0 baseline resource limits (configurable per deployment).
 */
export const WORKFLOW_LIMITS = {
  maxGraphBytes: 512 * 1024,
  maxNodes: 100,
  maxEdges: 200,
  maxTriggers: 1,
  maxNodeConfigBytes: 64 * 1024,
  maxNodeOutputBytes: 64 * 1024,
  maxExecutionSteps: 200,
  maxExpressionLength: 1024,
  maxHttpResponseBytes: 5 * 1024 * 1024,
  defaultHttpTimeoutMs: 30_000,
  maxHttpTimeoutMs: 120_000,
  maxHttpRedirects: 5,
  minDelayMs: 100,
  maxDelayMs: 24 * 60 * 60 * 1000,
} as const;

export const QUEUE_NAMES = {
  workflowExecution: "workflow-execution",
  workflowResume: "workflow-resume",
} as const;
