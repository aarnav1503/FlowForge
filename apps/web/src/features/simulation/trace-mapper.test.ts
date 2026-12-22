import { describe, expect, it } from "vitest";
import type { WorkflowEdge } from "@flowforge/workflow-schema";
import { buildSimulationTraceOverlay } from "./trace-mapper";
import { validateTriggerInputJson } from "./use-simulation-state";
import type { SimulationRunDetailDto } from "./types";

const EDGES: WorkflowEdge[] = [
  { id: "e1", source: "trigger_1", sourceHandle: "output", target: "cond_1", targetHandle: "input" },
  { id: "e2", source: "cond_1", sourceHandle: "true", target: "http_1", targetHandle: "input" },
  { id: "e3", source: "cond_1", sourceHandle: "false", target: "merge_1", targetHandle: "input_b" },
  { id: "e4", source: "http_1", sourceHandle: "output", target: "merge_1", targetHandle: "input_a" },
];

function makeRun(nodeResults: SimulationRunDetailDto["nodeResults"]): SimulationRunDetailDto {
  return {
    id: "sim-1",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    workflowVersionId: "ver-1",
    requestedById: "user-1",
    status: "COMPLETED",
    totalNodes: nodeResults.length,
    completedNodes: nodeResults.filter((n) => n.status === "COMPLETED").length,
    failedNodes: nodeResults.filter((n) => n.status === "FAILED").length,
    skippedNodes: nodeResults.filter((n) => n.status === "SKIPPED").length,
    unsupportedNodes: 0,
    errorCode: null,
    errorMessage: null,
    startedAt: "2026-12-22T09:00:00.000Z",
    finishedAt: "2026-12-22T09:00:00.050Z",
    durationMs: 50,
    triggerInput: {},
    fixturesSummary: [],
    options: { failFast: false, strictExpressions: true },
    warnings: [],
    traceEvents: [],
    nodeResults,
  };
}

describe("simulation trace-mapper and trigger input validation", () => {
  it("marks only edges whose sourceHandle is explicitly in activeHandles (never infers from endpoints)", () => {
    const run = makeRun([
      {
        id: "r1",
        nodeId: "trigger_1",
        nodeType: "manual_trigger",
        nodeVersion: 1,
        executionOrder: 1,
        status: "COMPLETED",
        inputRefs: null,
        output: { ok: true },
        outputTruncated: false,
        activeHandles: ["output"],
        selectedBranch: null,
        skipReason: null,
        simulatedDelayMs: null,
        mocked: false,
        errorCode: null,
        errorMessage: null,
        metadata: null,
        startedAt: "2026-12-22T09:00:00.000Z",
        finishedAt: "2026-12-22T09:00:00.005Z",
        durationMs: 5,
      },
      {
        id: "r2",
        nodeId: "cond_1",
        nodeType: "condition",
        nodeVersion: 1,
        executionOrder: 2,
        status: "COMPLETED",
        inputRefs: null,
        output: { result: true },
        outputTruncated: false,
        // ONLY true branch activated — false branch must remain untaken EVEN THOUGH merge_1 executed!
        activeHandles: ["true"],
        selectedBranch: "true",
        skipReason: null,
        simulatedDelayMs: null,
        mocked: false,
        errorCode: null,
        errorMessage: null,
        metadata: null,
        startedAt: "2026-12-22T09:00:00.006Z",
        finishedAt: "2026-12-22T09:00:00.010Z",
        durationMs: 4,
      },
      {
        id: "r3",
        nodeId: "http_1",
        nodeType: "http_request",
        nodeVersion: 1,
        executionOrder: 3,
        status: "COMPLETED",
        inputRefs: null,
        output: { status: 200 },
        outputTruncated: false,
        activeHandles: ["output"],
        selectedBranch: null,
        skipReason: null,
        simulatedDelayMs: null,
        mocked: true,
        errorCode: null,
        errorMessage: null,
        metadata: null,
        startedAt: "2026-12-22T09:00:00.011Z",
        finishedAt: "2026-12-22T09:00:00.020Z",
        durationMs: 9,
      },
      {
        id: "r4",
        nodeId: "merge_1",
        nodeType: "merge",
        nodeVersion: 1,
        executionOrder: 4,
        status: "COMPLETED",
        inputRefs: null,
        output: { merged: true },
        outputTruncated: false,
        activeHandles: ["output"],
        selectedBranch: null,
        skipReason: null,
        simulatedDelayMs: null,
        mocked: false,
        errorCode: null,
        errorMessage: null,
        metadata: null,
        startedAt: "2026-12-22T09:00:00.021Z",
        finishedAt: "2026-12-22T09:00:00.025Z",
        durationMs: 4,
      },
    ]);

    const overlay = buildSimulationTraceOverlay(run, EDGES);
    expect([...overlay.traversedEdgeIds].sort()).toEqual(["e1", "e2", "e4"]);
    expect([...overlay.untakenEdgeIds]).toEqual(["e3"]);
    expect(overlay.activeNodeId).toBeNull();
  });

  it("validates trigger input JSON objects and blocks arrays/invalid JSON/prototype keys", () => {
    expect(validateTriggerInputJson("")).toEqual({ valid: true, value: {} });
    expect(validateTriggerInputJson('{"a": 1}')).toEqual({ valid: true, value: { a: 1 } });
    expect(validateTriggerInputJson("[1, 2]").valid).toBe(false);
    expect(validateTriggerInputJson("{bad").valid).toBe(false);
    expect(validateTriggerInputJson('{"__proto__": {"polluted": true}}').valid).toBe(false);
  });
});
