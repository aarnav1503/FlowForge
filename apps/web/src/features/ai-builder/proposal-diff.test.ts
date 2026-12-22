import { describe, expect, it } from "vitest";
import { computeGraphDiff, diffStructuredFields } from "./proposal-diff";

describe("proposal-diff (Phase 20 deterministic diff engine)", () => {
  it("detects added, removed, modified, and unchanged nodes & edges strictly by stable ID", () => {
    const base = {
      nodes: [
        { id: "trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "http_1",
          type: "http_request",
          version: 1,
          label: "CRM Call",
          position: { x: 0, y: 120 },
          config: {
            method: "POST",
            url: "https://old.example.com",
            headers: { Accept: "application/json", "X-Custom": "keep" },
            nested: { flags: [true, false], unknownSibling: 42 },
          },
        },
        { id: "delay_1", type: "delay", version: 1, label: "Old Delay", position: { x: 0, y: 240 }, config: { duration: 1000, unit: "ms" } },
      ],
      edges: [
        { id: "e1", source: "trigger_1", sourceHandle: "output", target: "http_1", targetHandle: "input" },
        { id: "e2", source: "http_1", sourceHandle: "output", target: "delay_1", targetHandle: "input" },
      ],
    };

    const proposed = {
      nodes: [
        { id: "trigger_1", type: "manual_trigger", version: 1, label: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "http_1",
          type: "http_request",
          version: 1,
          label: "CRM Call",
          position: { x: 20, y: 120 },
          config: {
            method: "POST",
            url: "https://new.example.com",
            headers: { Accept: "application/json", "X-Custom": "keep" },
            nested: { flags: [true, true], unknownSibling: 42 },
          },
        },
        { id: "transform_1", type: "transform", version: 1, label: "Map Output", position: { x: 0, y: 240 }, config: { mappings: [] } },
      ],
      edges: [
        { id: "e1", source: "trigger_1", sourceHandle: "output", target: "http_1", targetHandle: "input" },
        { id: "e3", source: "http_1", sourceHandle: "output", target: "transform_1", targetHandle: "input" },
      ],
    };

    const baseClone = structuredClone(base);
    const propClone = structuredClone(proposed);
    const diff = computeGraphDiff(base, proposed);

    expect(diff.hasStableIdentity).toBe(true);
    expect(diff.summary).toMatchObject({
      addedNodes: 1,
      modifiedNodes: 1,
      removedNodes: 1,
      unchangedNodes: 1,
      addedEdges: 1,
      removedEdges: 1,
      modifiedEdges: 0,
      totalChanges: 5,
    });

    const httpDiff = diff.nodes.find((n) => n.id === "http_1");
    expect(httpDiff?.kind).toBe("MODIFIED");
    expect(httpDiff?.positionChanged).toBe(true);
    expect(httpDiff?.configChanges.map((c) => c.path)).toEqual([
      "config.nested.flags[1]",
      "config.url",
    ]);

    // Never mutates input graphs.
    expect(base).toEqual(baseClone);
    expect(proposed).toEqual(propClone);
  });

  it("redacts sensitive keys and distinguishes absent vs explicit null", () => {
    const fields = diffStructuredFields(
      { apiKey: "old-secret", note: null },
      { apiKey: "new-secret" },
      "config",
    );

    const apiKeyChange = fields.find((f) => f.path === "config.apiKey");
    expect(apiKeyChange?.redacted).toBe(true);
    expect(apiKeyChange?.before).toBe("[REDACTED]");
    expect(apiKeyChange?.after).toBe("[REDACTED]");

    const noteChange = fields.find((f) => f.path === "config.note");
    expect(noteChange?.kind).toBe("REMOVED");
    expect(noteChange?.hasBefore).toBe(true);
    expect(noteChange?.before).toBeNull();
    expect(noteChange?.hasAfter).toBe(false);
  });

  it("flags missing or duplicate stable IDs honestly", () => {
    const diff = computeGraphDiff(
      { nodes: [{ label: "No ID" }, { id: "dup", label: "A" }, { id: "dup", label: "B" }], edges: [] },
      { nodes: [], edges: [] },
    );
    expect(diff.hasStableIdentity).toBe(false);
    expect(diff.identityWarnings.length).toBeGreaterThanOrEqual(2);
  });
});
