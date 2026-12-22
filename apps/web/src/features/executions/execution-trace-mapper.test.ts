import { describe, expect, it } from "vitest";
import type { WorkflowEdge } from "@flowforge/workflow-schema";
import {
  applyExecutionEventToDetail,
  buildExecutionTraceOverlay,
  mergeExecutionLogs,
} from "./execution-trace-mapper";
import type { ExecutionDetailDto, ExecutionEventEnvelope, ExecutionLogDto } from "./types";

const EDGES: WorkflowEdge[] = [
  { id: "e1", source: "trigger_1", sourceHandle: "output", target: "cond_1", targetHandle: "input" },
  { id: "e2", source: "cond_1", sourceHandle: "true", target: "http_1", targetHandle: "input" },
  { id: "e3", source: "cond_1", sourceHandle: "false", target: "delay_1", targetHandle: "input" },
  { id: "e4", source: "http_1", sourceHandle: "output", target: "merge_1", targetHandle: "input_a" },
  { id: "e5", source: "delay_1", sourceHandle: "output", target: "merge_1", targetHandle: "input_b" },
];

function makeDetail(overrides: Partial<ExecutionDetailDto> = {}): ExecutionDetailDto {
  return {
    id: "exec-1",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    workflowVersionId: "ver-1",
    triggerType: "MANUAL",
    status: "COMPLETED",
    errorCode: null,
    errorMessage: null,
    correlationId: "cid-1",
    triggeredById: "u-1",
    queuedAt: "2026-12-22T10:00:00.000Z",
    startedAt: "2026-12-22T10:00:00.100Z",
    finishedAt: "2026-12-22T10:00:01.000Z",
    resumeAt: null,
    durationMs: 900,
    lastEventSequence: 5,
    nodeExecutions: [],
    progress: {
      executionId: "exec-1",
      status: "COMPLETED",
      totalNodes: 5,
      completedNodes: 4,
      failedNodes: 0,
      skippedNodes: 1,
      waitingNodes: 0,
      runningNodes: 0,
      pendingNodes: 0,
      cancelledNodes: 0,
      updatedAt: "2026-12-22T10:00:01.000Z",
    },
    ...overrides,
  };
}

describe("execution-trace-mapper", () => {
  it("marks traversed edges ONLY from explicit activeHandles and keeps untaken branches faded", () => {
    const detail = makeDetail({
      nodeExecutions: [
        {
          id: "n1",
          nodeId: "trigger_1",
          nodeType: "manual_trigger",
          nodeVersion: 1,
          attempt: 1,
          status: "COMPLETED",
          inputSummary: {},
          output: {},
          outputTruncated: false,
          activeHandles: ["output"],
          skipReason: null,
          errorCode: null,
          errorMessage: null,
          metadata: null,
          startedAt: "2026-12-22T10:00:00.100Z",
          finishedAt: "2026-12-22T10:00:00.120Z",
          durationMs: 20,
        },
        {
          id: "n2",
          nodeId: "cond_1",
          nodeType: "condition",
          nodeVersion: 1,
          attempt: 1,
          status: "COMPLETED",
          inputSummary: {},
          output: { matched: true },
          outputTruncated: false,
          activeHandles: ["true"],
          skipReason: null,
          errorCode: null,
          errorMessage: null,
          metadata: null,
          startedAt: "2026-12-22T10:00:00.130Z",
          finishedAt: "2026-12-22T10:00:00.150Z",
          durationMs: 20,
        },
        {
          id: "n3-a1",
          nodeId: "http_1",
          nodeType: "http_request",
          nodeVersion: 1,
          attempt: 1,
          status: "FAILED",
          inputSummary: {},
          output: null,
          outputTruncated: false,
          activeHandles: [],
          skipReason: null,
          errorCode: "TIMEOUT",
          errorMessage: "Timed out",
          metadata: null,
          startedAt: "2026-12-22T10:00:00.200Z",
          finishedAt: "2026-12-22T10:00:00.500Z",
          durationMs: 300,
        },
        {
          id: "n3-a2",
          nodeId: "http_1",
          nodeType: "http_request",
          nodeVersion: 1,
          attempt: 2,
          status: "COMPLETED",
          inputSummary: {},
          output: { status: 200 },
          outputTruncated: false,
          activeHandles: ["output"],
          skipReason: null,
          errorCode: null,
          errorMessage: null,
          metadata: null,
          startedAt: "2026-12-22T10:00:00.600Z",
          finishedAt: "2026-12-22T10:00:00.800Z",
          durationMs: 200,
        },
        {
          id: "n4",
          nodeId: "delay_1",
          nodeType: "delay",
          nodeVersion: 1,
          attempt: 1,
          status: "SKIPPED",
          inputSummary: null,
          output: null,
          outputTruncated: false,
          activeHandles: [],
          skipReason: "Branch false not taken",
          errorCode: null,
          errorMessage: null,
          metadata: null,
          startedAt: null,
          finishedAt: null,
          durationMs: null,
        },
        {
          id: "n5",
          nodeId: "merge_1",
          nodeType: "merge",
          nodeVersion: 1,
          attempt: 1,
          status: "COMPLETED",
          inputSummary: {},
          output: {},
          outputTruncated: false,
          activeHandles: ["output"],
          skipReason: null,
          errorCode: null,
          errorMessage: null,
          metadata: null,
          startedAt: "2026-12-22T10:00:00.850Z",
          finishedAt: "2026-12-22T10:00:00.900Z",
          durationMs: 50,
        },
      ],
    });

    const edgesBefore = structuredClone(EDGES);
    const overlay = buildExecutionTraceOverlay(detail, EDGES);

    expect(overlay.hasExplicitEdgeHandles).toBe(true);
    expect([...overlay.traversedEdgeIds].sort()).toEqual(["e1", "e2", "e4"]);
    expect([...overlay.untakenEdgeIds].sort()).toEqual(["e3", "e5"]);
    // Uses latest retry attempt (#2) while preserving attempt history (#1, #2).
    expect(overlay.latestByNodeId.get("http_1")?.attempt).toBe(2);
    expect(overlay.attemptsByNodeId.get("http_1")?.map((a) => a.attempt)).toEqual([1, 2]);
    // Never mutates canonical edges.
    expect(EDGES).toEqual(edgesBefore);
  });

  it("ignores duplicate/out-of-order events and refuses to regress terminal statuses", () => {
    const running = makeDetail({ status: "RUNNING", lastEventSequence: 4, finishedAt: null });
    const staleEvt: ExecutionEventEnvelope = {
      id: "evt-3",
      executionId: "exec-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      workspaceId: "ws-1",
      nodeExecutionId: null,
      nodeId: null,
      eventType: "EXECUTION_FAILED",
      sequence: 3,
      timestamp: "2026-12-22T10:00:00.500Z",
      payload: {},
    };
    expect(applyExecutionEventToDetail(running, staleEvt).status).toBe("RUNNING");

    const terminal = makeDetail({ status: "COMPLETED", lastEventSequence: 5 });
    const lateRunningEvt: ExecutionEventEnvelope = {
      ...staleEvt,
      id: "evt-9",
      eventType: "EXECUTION_STARTED",
      sequence: 9,
    };
    expect(applyExecutionEventToDetail(terminal, lateRunningEvt).status).toBe("COMPLETED");
  });

  it("deduplicates overlapping logs and sorts ascending by sequence", () => {
    const log = (id: string, sequence: number, message: string): ExecutionLogDto => ({
      id,
      executionId: "exec-1",
      nodeExecutionId: null,
      nodeId: null,
      sequence,
      level: "INFO",
      eventType: "TEST",
      message,
      meta: null,
      timestamp: "2026-12-22T10:00:00.000Z",
    });

    const merged = mergeExecutionLogs(
      [log("a", 2, "second"), log("b", 1, "first")],
      [log("a", 2, "second"), log("c", 3, "third")],
    );
    expect(merged.map((l) => l.sequence)).toEqual([1, 2, 3]);
  });
});
