import type { WorkflowDiffResponseDto } from "@flowforge/shared";
import { describe, expect, it } from "vitest";
import { mapWorkflowDiffToGraphDiff } from "./compare-mapper";

const BASE_DIFF: WorkflowDiffResponseDto = {
  workflowId: "11111111-1111-4111-8111-111111111111",
  from: {
    versionId: "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    versionNumber: 2,
    graphHash: "hash-v2",
    createdAt: "2026-12-21T14:00:00.000Z",
  },
  to: {
    versionId: "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    versionNumber: 3,
    graphHash: "hash-v3",
    createdAt: "2026-12-22T09:00:00.000Z",
  },
  summary: {
    addedNodes: 1,
    removedNodes: 1,
    modifiedNodes: 1,
    unchangedNodes: 1,
    addedEdges: 1,
    removedEdges: 0,
    modifiedEdges: 1,
    unchangedEdges: 1,
    metadataChanges: 1,
  },
  addedNodeIds: ["transform_1"],
  removedNodeIds: ["legacy_1"],
  modifiedNodeIds: ["http_request_1"],
  addedEdgeIds: ["e2"],
  removedEdgeIds: [],
  modifiedEdgeIds: ["e3"],
  nodes: {
    added: [
      {
        nodeId: "transform_1",
        status: "ADDED",
        typeChanged: false,
        versionChanged: false,
        positionChanged: false,
        configChanged: false,
        metadataChanged: false,
        beforeType: null,
        afterType: "transform",
        beforeVersion: null,
        afterVersion: 1,
        beforePosition: null,
        afterPosition: { x: 200, y: 280 },
        configChanges: [],
        metadataChanges: [],
        before: null,
        after: {
          id: "transform_1",
          type: "transform",
          version: 1,
          label: "Format Output",
          position: { x: 200, y: 280 },
          config: { mode: "replace", mappings: [] },
        },
      },
    ],
    removed: [
      {
        nodeId: "legacy_1",
        status: "REMOVED",
        typeChanged: false,
        versionChanged: false,
        positionChanged: false,
        configChanged: false,
        metadataChanged: false,
        beforeType: "delay",
        afterType: null,
        beforeVersion: 1,
        afterVersion: null,
        beforePosition: { x: 400, y: 150 },
        afterPosition: null,
        configChanges: [],
        metadataChanges: [],
        before: {
          id: "legacy_1",
          type: "delay",
          version: 1,
          label: "Old Delay",
          position: { x: 400, y: 150 },
          config: { durationMs: 500 },
        },
        after: null,
      },
    ],
    modified: [
      {
        nodeId: "http_request_1",
        status: "MODIFIED",
        typeChanged: false,
        versionChanged: false,
        positionChanged: true,
        configChanged: true,
        metadataChanged: true,
        beforeType: "http_request",
        afterType: "http_request",
        beforeVersion: 1,
        afterVersion: 1,
        beforePosition: { x: 200, y: 150 },
        afterPosition: { x: 220, y: 160 },
        configChanges: [
          {
            path: "headers.Authorization",
            kind: "MODIFIED",
            hasBefore: true,
            hasAfter: true,
            before: "[REDACTED]",
            after: "[REDACTED]",
            redacted: true,
          },
          {
            path: "nested.retries",
            kind: "MODIFIED",
            hasBefore: true,
            hasAfter: true,
            before: 2,
            after: 3,
            redacted: false,
          },
        ],
        metadataChanges: [
          {
            path: "label",
            kind: "MODIFIED",
            hasBefore: true,
            hasAfter: true,
            before: "POST v1",
            after: "POST v2",
            redacted: false,
          },
        ],
        before: {
          id: "http_request_1",
          type: "http_request",
          version: 1,
          label: "POST v1",
          position: { x: 200, y: 150 },
          config: { headers: { Authorization: "[REDACTED]" }, nested: { retries: 2 } },
        },
        after: {
          id: "http_request_1",
          type: "http_request",
          version: 1,
          label: "POST v2",
          position: { x: 220, y: 160 },
          config: { headers: { Authorization: "[REDACTED]" }, nested: { retries: 3 } },
        },
      },
    ],
  },
  edges: {
    added: [
      {
        edgeId: "e2",
        status: "ADDED",
        changes: [],
        before: null,
        after: {
          id: "e2",
          source: "http_request_1",
          sourceHandle: "output",
          target: "transform_1",
          targetHandle: "input",
        },
      },
    ],
    removed: [],
    modified: [
      {
        edgeId: "e3",
        status: "MODIFIED",
        changes: [
          {
            path: "label",
            kind: "MODIFIED",
            hasBefore: true,
            hasAfter: true,
            before: "Old",
            after: "New",
            redacted: false,
          },
        ],
        before: {
          id: "e3",
          source: "manual_trigger_1",
          sourceHandle: "output",
          target: "http_request_1",
          targetHandle: "input",
          label: "Old",
        },
        after: {
          id: "e3",
          source: "manual_trigger_1",
          sourceHandle: "output",
          target: "http_request_1",
          targetHandle: "input",
          label: "New",
        },
      },
    ],
  },
  metadataChanges: [
    {
      field: "label",
      kind: "MODIFIED",
      hasBefore: true,
      hasAfter: true,
      before: "v2",
      after: "v3",
    },
  ],
  warnings: ["Sample backend warning"],
};

describe("mapWorkflowDiffToGraphDiff", () => {
  it("maps authoritative backend diff entries, redaction flags, warnings, and summary verbatim", () => {
    const { graphDiff, missingUnchangedNodes, missingUnchangedEdges } =
      mapWorkflowDiffToGraphDiff(BASE_DIFF);

    expect(graphDiff.hasStableIdentity).toBe(false);
    expect(graphDiff.identityWarnings).toEqual(["Sample backend warning"]);
    expect(graphDiff.summary).toEqual({
      addedNodes: 1,
      modifiedNodes: 1,
      removedNodes: 1,
      unchangedNodes: 1,
      addedEdges: 1,
      modifiedEdges: 1,
      removedEdges: 0,
      totalChanges: 5,
    });
    expect(missingUnchangedNodes).toBe(1);
    expect(missingUnchangedEdges).toBe(1);

    const modified = graphDiff.nodes.find((n) => n.id === "http_request_1");
    expect(modified?.kind).toBe("MODIFIED");
    expect(modified?.positionChanged).toBe(true);
    expect(modified?.configChanges[0]).toEqual({
      path: "headers.Authorization",
      kind: "MODIFIED",
      hasBefore: true,
      hasAfter: true,
      before: "[REDACTED]",
      after: "[REDACTED]",
      redacted: true,
    });
    expect(modified?.metaChanges[0]?.path).toBe("label");

    const modifiedEdge = graphDiff.edges.find((e) => e.id === "e3");
    expect(modifiedEdge?.kind).toBe("MODIFIED");
    expect(modifiedEdge?.fieldChanges[0]?.path).toBe("label");
  });

  it("supplements only missing unchanged IDs from baseGraphJson without overriding backend entries", () => {
    const baseGraph = {
      nodes: [
        { id: "manual_trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 0, y: 0 }, config: {} },
        // Must NOT overwrite the backend's MODIFIED classification for http_request_1
        { id: "http_request_1", type: "http_request", version: 1, label: "SHOULD NOT OVERRIDE", position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [
        { id: "e1", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input" },
        // Must NOT overwrite backend's MODIFIED edge e3
        { id: "e3", source: "manual_trigger_1", sourceHandle: "output", target: "http_request_1", targetHandle: "input", label: "Stale" },
      ],
    };

    const { graphDiff, missingUnchangedNodes, missingUnchangedEdges } =
      mapWorkflowDiffToGraphDiff(BASE_DIFF, baseGraph);

    expect(missingUnchangedNodes).toBe(0);
    expect(missingUnchangedEdges).toBe(0);
    expect(graphDiff.nodes.filter((n) => n.id === "http_request_1")).toHaveLength(1);
    expect(graphDiff.nodes.find((n) => n.id === "http_request_1")?.kind).toBe("MODIFIED");
    expect(graphDiff.nodes.find((n) => n.id === "manual_trigger_1")?.kind).toBe("UNCHANGED");
    expect(graphDiff.edges.find((e) => e.id === "e1")?.kind).toBe("UNCHANGED");
    expect(graphDiff.edges.find((e) => e.id === "e3")?.kind).toBe("MODIFIED");
  });
});
