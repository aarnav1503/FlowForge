import { z } from "zod";
import { WORKFLOW_LIMITS } from "./constants.js";

/**
 * Canonical Phase 7 simulation contracts, limits, and DTO schemas.
 * Completely isolated from Phase 4/6 production execution contracts.
 */
export const SIMULATION_LIMITS = {
  maxNodes: WORKFLOW_LIMITS.maxNodes,
  maxEdges: WORKFLOW_LIMITS.maxEdges,
  maxInputBytes: 128 * 1024,
  maxMockResponseBytes: 64 * 1024,
  maxTotalFixtureBytes: 512 * 1024,
  maxNodeOutputBytes: WORKFLOW_LIMITS.maxNodeOutputBytes,
  maxSteps: WORKFLOW_LIMITS.maxExecutionSteps,
  maxRuntimeMs: 10_000,
  maxConcurrentPerWorkspace: 5,
  maxRunsPerMinutePerUser: 30,
  maxTraceEvents: 500,
} as const;

export const SIMULATION_STATUSES = [
  "VALIDATING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
] as const;
export type SimulationStatus = (typeof SIMULATION_STATUSES)[number];

export const SIMULATION_NODE_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "SKIPPED",
  "UNSUPPORTED",
] as const;
export type SimulationNodeStatus = (typeof SIMULATION_NODE_STATUSES)[number];

export const SIMULATION_TRACE_EVENT_TYPES = [
  "SIMULATION_REQUESTED",
  "SIMULATION_VALIDATED",
  "SIMULATION_STARTED",
  "NODE_SIMULATION_STARTED",
  "NODE_SIMULATION_COMPLETED",
  "NODE_SIMULATION_FAILED",
  "NODE_SIMULATION_SKIPPED",
  "SIMULATION_COMPLETED",
  "SIMULATION_FAILED",
  "SIMULATION_CANCELLED",
] as const;
export type SimulationTraceEventType = (typeof SIMULATION_TRACE_EVENT_TYPES)[number];

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function hasUnsafeObjectKeys(
  value: unknown,
  seen = new WeakSet<object>(),
): boolean {
  if (value === null || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeObjectKeys(item, seen));
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc && "value" in desc && hasUnsafeObjectKeys(desc.value, seen)) {
      return true;
    }
  }
  return false;
}

function jsonByteLength(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? "null", "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const safeRecordSchema = z
  .unknown()
  .refine(
    (val): val is Record<string, unknown> =>
      val !== null && typeof val === "object" && !Array.isArray(val),
    "Must be a JSON object.",
  )
  .refine(
    (val) => !hasUnsafeObjectKeys(val),
    "Object contains forbidden prototype keys.",
  );

export const simulationHttpFixtureSchema = z
  .object({
    nodeId: z.string().trim().min(1).max(64),
    status: z.number().int().min(100).max(599).default(200),
    statusText: z.string().max(64).optional(),
    headers: z
      .unknown()
      .default({})
      .refine(
        (val): val is Record<string, string> =>
          val !== null &&
          typeof val === "object" &&
          !Array.isArray(val) &&
          !hasUnsafeObjectKeys(val) &&
          Object.values(val).every((v) => typeof v === "string" && v.length <= 1024),
        "Headers must be a safe string map without forbidden keys (max 1024 chars per value).",
      ),
    body: z.unknown().default(null),
  })
  .strict()
  .superRefine((fixture, ctx) => {
    if (hasUnsafeObjectKeys(fixture)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Mock fixture contains forbidden object keys.",
      });
    }
    if (jsonByteLength(fixture.body) > SIMULATION_LIMITS.maxMockResponseBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["body"],
        message: `Mock response body exceeds ${SIMULATION_LIMITS.maxMockResponseBytes} bytes.`,
      });
    }
  });

export const simulationOptionsSchema = z
  .object({
    failFast: z.boolean().default(false),
    strictExpressions: z.boolean().default(true),
  })
  .strict()
  .default({ failFast: false, strictExpressions: true });

export const simulationStartSchema = z
  .object({
    workflowVersionId: z.string().uuid().optional(),
    triggerInput: safeRecordSchema.default({}),
    httpFixtures: z.array(simulationHttpFixtureSchema).max(100).default([]),
    options: simulationOptionsSchema,
  })
  .strict()
  .superRefine((input, ctx) => {
    if (hasUnsafeObjectKeys(input.triggerInput)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["triggerInput"],
        message: "triggerInput contains forbidden object keys.",
      });
    }
    if (jsonByteLength(input.triggerInput) > SIMULATION_LIMITS.maxInputBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["triggerInput"],
        message: `triggerInput exceeds ${SIMULATION_LIMITS.maxInputBytes} bytes.`,
      });
    }
    if (jsonByteLength(input.httpFixtures) > SIMULATION_LIMITS.maxTotalFixtureBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["httpFixtures"],
        message: `Total httpFixtures payload exceeds ${SIMULATION_LIMITS.maxTotalFixtureBytes} bytes.`,
      });
    }
    const seenNodeIds = new Set<string>();
    for (const fixture of input.httpFixtures) {
      if (seenNodeIds.has(fixture.nodeId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["httpFixtures"],
          message: `Duplicate mock fixture for nodeId "${fixture.nodeId}".`,
        });
      }
      seenNodeIds.add(fixture.nodeId);
    }
  });

export const listSimulationsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().min(1).max(512).optional(),
    status: z.enum(SIMULATION_STATUSES).optional(),
  })
  .strict();

export type SimulationHttpFixtureInput = z.infer<typeof simulationHttpFixtureSchema>;
export type SimulationOptionsInput = z.infer<typeof simulationOptionsSchema>;
export type SimulationStartDto = z.infer<typeof simulationStartSchema>;
export type ListSimulationsQueryDto = z.infer<typeof listSimulationsQuerySchema>;

export interface SimulationTraceEvent {
  sequence: number;
  type: SimulationTraceEventType;
  nodeId: string | null;
  nodeType: string | null;
  timestamp: string;
  message: string;
  meta?: Record<string, unknown>;
}

export interface SimulationWarningDto {
  code: string;
  severity: "info" | "warning";
  nodeId: string;
  message: string;
}

export interface SimulationNodeResultDto {
  id: string;
  nodeId: string;
  nodeType: string;
  nodeVersion: number;
  executionOrder: number;
  status: SimulationNodeStatus;
  inputRefs: Record<string, unknown> | null;
  output: unknown;
  outputTruncated: boolean;
  activeHandles: string[];
  selectedBranch: string | null;
  skipReason: string | null;
  simulatedDelayMs: number | null;
  mocked: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  metadata: Record<string, unknown> | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface SimulationRunSummaryDto {
  id: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string;
  requestedById: string | null;
  status: SimulationStatus;
  totalNodes: number;
  completedNodes: number;
  failedNodes: number;
  skippedNodes: number;
  unsupportedNodes: number;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface SimulationRunDetailDto extends SimulationRunSummaryDto {
  triggerInput: Record<string, unknown>;
  fixturesSummary: Array<{ nodeId: string; status: number }>;
  options: SimulationOptionsInput;
  warnings: SimulationWarningDto[];
  traceEvents: SimulationTraceEvent[];
  nodeResults: SimulationNodeResultDto[];
}
