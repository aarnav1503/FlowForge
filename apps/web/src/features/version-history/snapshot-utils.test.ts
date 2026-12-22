import { describe, expect, it } from "vitest";
import { formatVersionSource, inspectSnapshotGraph } from "./snapshot-utils";

describe("snapshot-utils (Phase 22)", () => {
  it("validates well-formed snapshot graphs and preserves unknown node types visibly", () => {
    const result = inspectSnapshotGraph({
      schemaVersion: "1.0",
      nodes: [
        { id: "t1", type: "manual_trigger", version: 1, label: "Start", position: { x: 0, y: 0 }, config: {} },
        { id: "c1", type: "custom_plugin", version: 1, label: "Legacy", position: { x: 0, y: 120 }, config: { keep: true } },
      ],
      edges: [
        { id: "e1", source: "t1", sourceHandle: "output", target: "c1", targetHandle: "input" },
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.nodeCount).toBe(2);
    expect(result.edgeCount).toBe(1);
    expect(result.unknownNodeIds).toEqual(["c1"]);
  });

  it("rejects malformed snapshots and prototype-pollution keys safely", () => {
    expect(inspectSnapshotGraph(null).valid).toBe(false);
    expect(inspectSnapshotGraph({ nodes: "bad", edges: [] }).valid).toBe(false);

    const poisoned = JSON.parse('{"nodes":[],"edges":[],"__proto__":{"polluted":true}}') as unknown;
    const res = inspectSnapshotGraph(poisoned);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/forbidden prototype keys/i);
  });

  it("formats version sources clearly", () => {
    expect(formatVersionSource("MANUAL_SAVE")).toBe("Manual snapshot");
    expect(formatVersionSource("AUTO_SNAPSHOT_ON_EXECUTE")).toBe("Auto snapshot (on execute)");
    expect(formatVersionSource("RESTORED")).toBe("Restored version");
    expect(formatVersionSource("OTHER")).toBe("OTHER");
  });
});
