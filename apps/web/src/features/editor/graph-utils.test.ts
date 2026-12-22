import { describe, expect, it } from "vitest";
import { WORKFLOW_SCHEMA_VERSION, type WorkflowDefinitionV1 } from "@flowforge/workflow-schema";
import {
  createNodeFromManifest,
  generateEdgeId,
  generateNodeId,
  isValidUuid,
  parseDraftGraph,
  validateEditorGraph,
  validateProposedConnection,
} from "./graph-utils";
import { listCanonicalNodeManifests } from "./node-catalog";

describe("editor graph-utils and canonical node catalog", () => {
  it("exposes exactly the seven canonical node types from node-sdk", () => {
    const types = listCanonicalNodeManifests()
      .map((m) => m.type)
      .sort();
    expect(types).toEqual([
      "condition",
      "delay",
      "http_request",
      "manual_trigger",
      "merge",
      "transform",
      "webhook_trigger",
    ]);
  });

  it("generates unique canonical node and edge IDs", () => {
    const nodeIds = new Set<string>();
    const first = generateNodeId("http_request", nodeIds);
    nodeIds.add(first);
    const second = generateNodeId("http_request", nodeIds);
    expect(first).toBe("http_request_1");
    expect(second).toBe("http_request_2");
    expect(first).toMatch(/^[a-z][a-z0-9_]{1,63}$/);
    expect(second).toMatch(/^[a-z][a-z0-9_]{1,63}$/);

    const edgeIds = new Set<string>();
    const e1 = generateEdgeId(first, second, edgeIds);
    edgeIds.add(e1);
    const e2 = generateEdgeId(first, second, edgeIds);
    expect(e1).not.toBe(e2);
    expect(e1).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it("validates connections against ports, self-loops, duplicates, and DAG cycles", () => {
    const trigger = createNodeFromManifest("manual_trigger", 1, { x: 0, y: 0 }, new Set());
    const http = createNodeFromManifest(
      "http_request",
      1,
      { x: 0, y: 120 },
      new Set([trigger.id]),
    );
    const delay = createNodeFromManifest(
      "delay",
      1,
      { x: 0, y: 240 },
      new Set([trigger.id, http.id]),
    );

    const graph: WorkflowDefinitionV1 = {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      nodes: [trigger, http, delay],
      edges: [
        {
          id: "e1",
          source: trigger.id,
          sourceHandle: "output",
          target: http.id,
          targetHandle: "input",
        },
        {
          id: "e2",
          source: http.id,
          sourceHandle: "output",
          target: delay.id,
          targetHandle: "input",
        },
      ],
    };

    // Valid new connection
    expect(
      validateProposedConnection(
        { ...graph, edges: graph.edges.slice(0, 1) },
        { source: http.id, sourceHandle: "output", target: delay.id, targetHandle: "input" },
      ).valid,
    ).toBe(true);

    // Self-loop rejected
    expect(
      validateProposedConnection(graph, {
        source: http.id,
        sourceHandle: "output",
        target: http.id,
        targetHandle: "input",
      }),
    ).toMatchObject({ valid: false, reason: expect.stringMatching(/self-connection/i) });

    // Duplicate edge rejected
    expect(
      validateProposedConnection(graph, {
        source: trigger.id,
        sourceHandle: "output",
        target: http.id,
        targetHandle: "input",
      }),
    ).toMatchObject({ valid: false, reason: expect.stringMatching(/already exists/i) });

    // Invalid port rejected
    expect(
      validateProposedConnection(graph, {
        source: http.id,
        sourceHandle: "nonexistent",
        target: delay.id,
        targetHandle: "input",
      }).valid,
    ).toBe(false);

    // Cycle rejected
    expect(
      validateProposedConnection(graph, {
        source: delay.id,
        sourceHandle: "output",
        target: http.id,
        targetHandle: "input",
      }),
    ).toMatchObject({ valid: false, reason: expect.stringMatching(/cycle/i) });
  });

  it("preserves unknown nodes safely and flags them during validation", () => {
    const parsed = parseDraftGraph({
      schemaVersion: "1.0",
      nodes: [
        {
          id: "legacy_node_1",
          type: "legacy_custom",
          version: 2,
          position: { x: 100, y: 100 },
          config: { customKey: "preserved-value" },
        },
      ],
      edges: [],
    });

    expect(parsed.nodes[0]?.config).toEqual({ customKey: "preserved-value" });
    const summary = validateEditorGraph(parsed);
    expect(summary.unknownNodeIds.has("legacy_node_1")).toBe(true);
    expect(summary.errors.some((issue) => issue.code === "UNKNOWN_NODE_TYPE")).toBe(true);
  });

  it("validates UUID strings accurately", () => {
    expect(isValidUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
    expect(isValidUuid(undefined)).toBe(false);
  });
});
