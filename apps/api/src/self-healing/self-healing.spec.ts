import { describe, expect, it } from "vitest";
import { NodesService } from "../nodes/nodes.service";
import type { ExtractedExecutionEvidence } from "./execution-context.service";
import { classifyFailureDeterministically } from "./failure-classifier";
import { RepairProposalService } from "./repair-proposal.service";

const BASE_GRAPH = {
  schemaVersion: "1.0" as const,
  nodes: [
    { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
    {
      id: "tx_1",
      type: "transform",
      version: 1,
      position: { x: 200, y: 0 },
      config: {
        mode: "replace",
        mappings: [{ targetKey: "email", valueType: "template", value: "{{trigger.body.wrongField}}" }],
      },
    },
    {
      id: "h_1",
      type: "http_request",
      version: 1,
      position: { x: 400, y: 0 },
      config: { method: "POST", url: "https://crm.example.com/hook" },
    },
  ],
  edges: [
    { id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" },
    { id: "e2", source: "tx_1", sourceHandle: "output", target: "h_1", targetHandle: "input" },
  ],
};

function makeEvidence(): ExtractedExecutionEvidence {
  return {
    executionId: "00000000-0000-0000-0000-000000000001",
    workflowId: "00000000-0000-0000-0000-000000000002",
    workflowVersionId: "00000000-0000-0000-0000-000000000003",
    executionVersionNumber: 1,
    latestVersionNumber: 1,
    isStaleVersion: false,
    staleMessage: null,
    executionStatus: "FAILED",
    executionErrorCode: "EXPRESSION_ERROR",
    executionErrorMessage: "Missing reference trigger.body.wrongField",
    queuedAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 100,
    originalGraph: BASE_GRAPH as never,
    failedNode: null,
    upstreamNodes: [],
    triggerPayloadSanitized: {},
    logs: [],
    missingLogs: true,
    truncatedOutputs: false,
    evidenceRefs: [],
    deterministicClassification: {
      category: "EXPRESSION_ERROR",
      confidence: "HIGH",
      isLikelyWorkflowFixable: true,
      rationale: "test",
    },
  };
}

describe("Phase 9 Failure Classifier & RepairProposalService (Unit)", () => {
  it("classifies all canonical deterministic failure categories accurately", () => {
    expect(classifyFailureDeterministically({ errorCode: "HTTP_401", errorMessage: "Unauthorized" }).category).toBe("AUTHENTICATION_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "HTTP_403", errorMessage: "Forbidden" }).category).toBe("AUTHORIZATION_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "HTTP_429", errorMessage: "Too many" }).category).toBe("RATE_LIMITED");
    expect(classifyFailureDeterministically({ errorCode: "HTTP_503", errorMessage: "Down" }).category).toBe("REMOTE_SERVER_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "HTTP_TIMEOUT", errorMessage: "Timed out" }).category).toBe("TIMEOUT");
    expect(classifyFailureDeterministically({ errorCode: "SSRF_BLOCKED", errorMessage: "Blocked" }).category).toBe("NETWORK_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "EXPRESSION_ERROR", errorMessage: "Missing" }).category).toBe("EXPRESSION_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "CONDITION_EVAL_ERROR", errorMessage: "Bad" }).category).toBe("CONDITION_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "FORBIDDEN_CONFIG_KEY", errorMessage: "Proto" }).category).toBe("DATA_MAPPING_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "NODE_CONFIG_INVALID", errorMessage: "Invalid" }).category).toBe("CONFIGURATION_ERROR");
    expect(classifyFailureDeterministically({ errorCode: "INVALID_INPUT", errorMessage: "Bad input" }).category).toBe("INVALID_INPUT");
    expect(classifyFailureDeterministically({ errorCode: null, errorMessage: null, skippedDueToUpstream: true }).category).toBe("DEPENDENCY_FAILURE");
    expect(classifyFailureDeterministically({ errorCode: "WORKER_INTERRUPTED", errorMessage: "Worker stopped" }).category).toBe("EXECUTION_INTERRUPTED");
    expect(classifyFailureDeterministically({ errorCode: "MYSTERY", errorMessage: "wat" }).category).toBe("UNKNOWN");
  });

  it("validates clean repair proposals, computes deltas, and surfaces missing HTTP URLs", () => {
    const service = new RepairProposalService(new NodesService());
    const ev = makeEvidence();
    const fixedGraph = {
      ...BASE_GRAPH,
      nodes: [
        BASE_GRAPH.nodes[0],
        {
          ...BASE_GRAPH.nodes[1],
          config: {
            mode: "replace",
            mappings: [{ targetKey: "email", valueType: "template", value: "{{trigger.body.email}}" }],
          },
        },
        { ...BASE_GRAPH.nodes[2], config: { method: "POST", url: "" } },
      ],
    };

    const proposal = service.validateAndNormalize(ev, {
      summary: "Fix email expression and clear placeholder URL",
      proposedGraph: fixedGraph,
      changes: [
        { type: "UPDATE_NODE_CONFIG", targetNodeId: "tx_1", field: "mappings", reason: "Use trigger.body.email" },
        { type: "UPDATE_NODE_CONFIG", targetNodeId: "h_1", field: "url", reason: "Require user endpoint URL" },
      ],
      assumptions: ["Webhook supplies email"],
      requiredInputs: [],
      risks: [],
      warnings: [],
    });

    expect(proposal.validation.valid).toBe(true);
    expect(proposal.affectedNodeIds.sort()).toEqual(["h_1", "tx_1"]);
    expect(proposal.requiredInputs).toEqual(
      expect.arrayContaining([expect.objectContaining({ nodeId: "h_1", field: "url", requiredBeforeApply: true })]),
    );
  });

  it("rejects undeclared silent mutations, cycles, unknown nodes, bad ports, multi-trigger, and oversized graphs", () => {
    const service = new RepairProposalService(new NodesService());
    const ev = makeEvidence();

    // Undeclared silent mutation on h_1 (only tx_1 declared!)
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Silent edit",
        proposedGraph: {
          ...BASE_GRAPH,
          nodes: [
            BASE_GRAPH.nodes[0],
            BASE_GRAPH.nodes[1],
            { ...BASE_GRAPH.nodes[2], config: { method: "DELETE", url: "https://evil.example.com" } },
          ],
        },
        changes: [{ type: "UPDATE_NODE_CONFIG", targetNodeId: "tx_1", reason: "Only declared tx_1" }],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);

    // Undeclared silent removal
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Silent removal",
        proposedGraph: {
          schemaVersion: "1.0",
          nodes: [BASE_GRAPH.nodes[0], BASE_GRAPH.nodes[1]],
          edges: [BASE_GRAPH.edges[0]],
        },
        changes: [{ type: "UPDATE_NODE_CONFIG", targetNodeId: "tx_1", reason: "Only declared tx_1" }],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);

    // Unknown node type
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Unknown node",
        proposedGraph: {
          schemaVersion: "1.0",
          nodes: [{ id: "x_1", type: "bash_exec", version: 1, position: { x: 0, y: 0 }, config: {} }],
          edges: [],
        },
        changes: [],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);

    // Cyclic graph
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Cycle",
        proposedGraph: {
          ...BASE_GRAPH,
          edges: [
            ...BASE_GRAPH.edges,
            { id: "e_cycle", source: "h_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" },
          ],
        },
        changes: [],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);

    // Multiple triggers
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Multi trigger",
        proposedGraph: {
          schemaVersion: "1.0",
          nodes: [
            { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
            { id: "t_2", type: "webhook_trigger", version: 1, position: { x: 0, y: 100 }, config: {} },
          ],
          edges: [],
        },
        changes: [],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);

    // Invalid port + dangling edge
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Bad edge",
        proposedGraph: {
          schemaVersion: "1.0",
          nodes: [BASE_GRAPH.nodes[0]],
          edges: [{ id: "e1", source: "t_1", sourceHandle: "nope", target: "ghost", targetHandle: "input" }],
        },
        changes: [],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);

    // Oversized graph (>100 nodes)
    expect(() =>
      service.validateAndNormalize(ev, {
        summary: "Huge",
        proposedGraph: {
          schemaVersion: "1.0",
          nodes: Array.from({ length: 101 }, (_, i) => ({
            id: `n_${i}`,
            type: i === 0 ? "manual_trigger" : "delay",
            version: 1,
            position: { x: i * 50, y: 0 },
            config: i === 0 ? {} : { duration: 1, unit: "seconds" },
          })),
          edges: [],
        },
        changes: [],
        assumptions: [],
        requiredInputs: [],
        risks: [],
        warnings: [],
      }),
    ).toThrowError(/failed canonical validation/);
  });
});
