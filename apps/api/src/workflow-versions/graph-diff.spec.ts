import { describe, expect, it } from "vitest";
import { diffStructuredValues, diffWorkflowVersions, type VersionSnapshotForDiff } from "./graph-diff";

function makeVer(overrides: Partial<VersionSnapshotForDiff> & { id: string; versionNumber: number; graphJson: unknown }): VersionSnapshotForDiff {
  return {
    workflowId: "wf-1",
    snapshotName: "Order Flow",
    schemaVersion: "1.0",
    label: null,
    changeDescription: null,
    graphHash: "a".repeat(64),
    createdAt: new Date("2026-12-21T12:00:00.000Z"),
    ...overrides,
  };
}

describe("Phase 10 Deterministic Graph Diff Engine (Unit)", () => {
  it("computes field-level config diffs, ignores object key order, preserves array order, and distinguishes null vs absent", () => {
    const before = {
      method: "GET",
      timeout: 5000,
      url: "https://api.example.com/users",
      nested: { b: 2, a: 1 },
      ordered: ["first", "second"],
      nullableField: null,
    };
    const after = {
      url: "https://api.example.com/users",
      timeout: 5000,
      method: "POST",
      nested: { a: 1, b: 2 },
      ordered: ["second", "first"],
      addedField: null,
    };

    const diffs = diffStructuredValues(before, after);
    const byPath = new Map(diffs.map((d) => [d.path, d]));

    expect(byPath.get("method")).toMatchObject({ kind: "MODIFIED", before: "GET", after: "POST" });
    expect(byPath.has("timeout")).toBe(false);
    expect(byPath.has("url")).toBe(false);
    expect(byPath.has("nested.a")).toBe(false);
    expect(byPath.has("nested.b")).toBe(false);
    // Swapped array order MUST be reported as changed.
    expect(byPath.get("ordered[0]")).toMatchObject({ kind: "MODIFIED", before: "first", after: "second" });
    expect(byPath.get("ordered[1]")).toMatchObject({ kind: "MODIFIED", before: "second", after: "first" });
    // Explicit null vs absent distinction.
    expect(byPath.get("nullableField")).toMatchObject({
      kind: "REMOVED",
      hasBefore: true,
      hasAfter: false,
      before: null,
    });
    expect(byPath.get("addedField")).toMatchObject({
      kind: "ADDED",
      hasBefore: false,
      hasAfter: true,
      after: null,
    });
  });

  it("identifies added/removed/modified/unchanged nodes, edges, metadata changes, and redacts secrets without mutating inputs", () => {
    const v1Graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "h_1",
          type: "http_request",
          version: 1,
          position: { x: 200, y: 0 },
          config: { method: "GET", timeout: 5000, apiKey: "old-secret-value" },
        },
        { id: "old_1", type: "delay", version: 1, position: { x: 400, y: 0 }, config: { duration: 1, unit: "seconds" } },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "h_1", targetHandle: "input" },
        { id: "e2", source: "h_1", sourceHandle: "output", target: "old_1", targetHandle: "input" },
      ],
    };

    const v2Graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "h_1",
          type: "http_request",
          version: 1,
          position: { x: 240, y: 0 },
          config: { method: "POST", timeout: 5000, apiKey: "new-secret-value" },
        },
        { id: "new_1", type: "transform", version: 1, position: { x: 400, y: 0 }, config: { mode: "replace", mappings: [] } },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "h_1", targetHandle: "input" },
        { id: "e3", source: "h_1", sourceHandle: "output", target: "new_1", targetHandle: "input" },
      ],
    };

    const v1Freeze = JSON.stringify(v1Graph);
    const v2Freeze = JSON.stringify(v2Graph);

    const v1 = makeVer({ id: "v1", versionNumber: 1, label: "initial", graphJson: v1Graph });
    const v2 = makeVer({ id: "v2", versionNumber: 2, snapshotName: "Renamed Flow", label: "updated", graphJson: v2Graph });

    const diff1 = diffWorkflowVersions(v1, v2);
    const diff2 = diffWorkflowVersions(v1, v2);

    // Determinism & zero input mutation.
    expect(diff1).toEqual(diff2);
    expect(JSON.stringify(v1Graph)).toBe(v1Freeze);
    expect(JSON.stringify(v2Graph)).toBe(v2Freeze);

    expect(diff1.summary).toEqual({
      addedNodes: 1,
      removedNodes: 1,
      modifiedNodes: 1,
      unchangedNodes: 1,
      addedEdges: 1,
      removedEdges: 1,
      modifiedEdges: 0,
      unchangedEdges: 1,
      metadataChanges: 2,
    });
    expect(diff1.addedNodeIds).toEqual(["new_1"]);
    expect(diff1.removedNodeIds).toEqual(["old_1"]);
    expect(diff1.modifiedNodeIds).toEqual(["h_1"]);

    const hDiff = diff1.nodes.modified[0]!;
    expect(hDiff.positionChanged).toBe(true);
    expect(hDiff.configChanged).toBe(true);
    expect(hDiff.typeChanged).toBe(false);
    expect(hDiff.configChanges.map((c) => c.path)).toEqual(["apiKey", "method"]);

    // Sensitive secret values MUST be redacted in diff output.
    const serialized = JSON.stringify(diff1);
    expect(serialized).not.toContain("old-secret-value");
    expect(serialized).not.toContain("new-secret-value");
    expect(hDiff.configChanges.find((c) => c.path === "apiKey")).toMatchObject({
      redacted: true,
      before: "[REDACTED]",
      after: "[REDACTED]",
    });

    // Metadata diffs separated cleanly from graph diffs.
    expect(diff1.metadataChanges.map((m) => m.field).sort()).toEqual(["label", "snapshotName"]);
  });

  it("detects modified edges and skips prototype-pollution keys safely", () => {
    const v1 = makeVer({
      id: "v1",
      versionNumber: 1,
      graphJson: {
        nodes: [],
        edges: [{ id: "e1", source: "a", sourceHandle: "true", target: "b", targetHandle: "input" }],
      },
    });
    const v2 = makeVer({
      id: "v2",
      versionNumber: 2,
      graphJson: {
        nodes: [],
        edges: [{ id: "e1", source: "a", sourceHandle: "false", target: "c", targetHandle: "input" }],
      },
    });

    const diff = diffWorkflowVersions(v1, v2);
    expect(diff.modifiedEdgeIds).toEqual(["e1"]);
    expect(diff.edges.modified[0]?.changes.map((c) => c.path)).toEqual(["sourceHandle", "target"]);

    // Prototype keys ignored safely.
    const protoA = JSON.parse('{"safe":1,"__proto__":{"polluted":true}}');
    const protoB = JSON.parse('{"safe":1}');
    expect(diffStructuredValues(protoA, protoB)).toEqual([]);
  });
});
