import { describe, expect, it } from "vitest";
import {
  WORKFLOW_SCHEMA_VERSION,
  canonicalizeJson,
  createEmptyWorkflowDefinition,
  validateWorkflowGraph,
  workflowDefinitionShellSchema,
} from "./index.js";

const validLinearGraph = {
  schemaVersion: "1.0" as const,
  nodes: [
    {
      id: "trigger_1",
      type: "manual_trigger",
      version: 1,
      position: { x: 100, y: 150 },
      config: {},
    },
    {
      id: "check_1",
      type: "condition",
      version: 1,
      position: { x: 350, y: 150 },
      config: { combinator: "and", rules: [] },
    },
    {
      id: "transform_1",
      type: "transform",
      version: 1,
      position: { x: 600, y: 100 },
      config: { mode: "replace", mappings: [] },
    },
  ],
  edges: [
    {
      id: "e_1",
      source: "trigger_1",
      sourceHandle: "output",
      target: "check_1",
      targetHandle: "input",
    },
    {
      id: "e_2",
      source: "check_1",
      sourceHandle: "true",
      target: "transform_1",
      targetHandle: "input",
    },
  ],
};

describe("@flowforge/workflow-schema", () => {
  it("preserves backward-compatible workflowDefinitionShellSchema", () => {
    const parsed = workflowDefinitionShellSchema.parse(createEmptyWorkflowDefinition());
    expect(parsed.schemaVersion).toBe(WORKFLOW_SCHEMA_VERSION);
  });

  it("validates a valid linear workflow in execute mode with zero errors", () => {
    const result = validateWorkflowGraph(validLinearGraph, { mode: "execute" });
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  it("allows empty draft graph with TRIGGER_MISSING warning, rejects in execute mode", () => {
    const draft = validateWorkflowGraph(createEmptyWorkflowDefinition(), { mode: "draft" });
    expect(draft.valid).toBe(true);
    expect(draft.warnings.some((w) => w.code === "TRIGGER_MISSING")).toBe(true);

    const exec = validateWorkflowGraph(createEmptyWorkflowDefinition(), { mode: "execute" });
    expect(exec.valid).toBe(false);
    expect(exec.errors.some((e) => e.code === "TRIGGER_MISSING")).toBe(true);
  });

  it("rejects unsupported schemaVersion", () => {
    const result = validateWorkflowGraph({ schemaVersion: "2.0", nodes: [], edges: [] });
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.code).toBe("SCHEMA_VERSION_UNSUPPORTED");
  });

  it("rejects unsupported node types", () => {
    const result = validateWorkflowGraph({
      schemaVersion: "1.0",
      nodes: [
        { id: "bad_node", type: "shell_exec", version: 1, position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [],
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "UNKNOWN_NODE_TYPE")).toBe(true);
  });

  it("rejects duplicate node ids, missing edge nodes, and invalid port handles", () => {
    const result = validateWorkflowGraph({
      schemaVersion: "1.0",
      nodes: [
        { id: "trigger_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        { id: "trigger_1", type: "manual_trigger", version: 1, position: { x: 10, y: 10 }, config: {} },
        { id: "check_1", type: "condition", version: 1, position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [
        {
          id: "e_bad_port",
          source: "check_1",
          sourceHandle: "maybe",
          target: "trigger_1",
          targetHandle: "input",
        },
        {
          id: "e_missing",
          source: "trigger_1",
          sourceHandle: "output",
          target: "ghost_1",
          targetHandle: "input",
        },
      ],
    });
    expect(result.valid).toBe(false);
    const codes = result.errors.map((e) => e.code);
    expect(codes).toContain("DUPLICATE_NODE_ID");
    expect(codes).toContain("EDGE_INVALID_PORT");
    expect(codes).toContain("EDGE_MISSING_NODE");
  });

  it("rejects self-loops and multi-node cycles (strict DAG)", () => {
    const selfLoop = validateWorkflowGraph({
      schemaVersion: "1.0",
      nodes: [
        { id: "step_a", type: "transform", version: 1, position: { x: 0, y: 0 }, config: {} },
      ],
      edges: [
        { id: "e_self", source: "step_a", sourceHandle: "output", target: "step_a", targetHandle: "input" },
      ],
    });
    expect(selfLoop.valid).toBe(false);
    expect(selfLoop.errors.some((e) => e.code === "EDGE_SELF_LOOP")).toBe(true);

    const cycle = validateWorkflowGraph({
      schemaVersion: "1.0",
      nodes: [
        { id: "trigger_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        { id: "step_a", type: "transform", version: 1, position: { x: 100, y: 0 }, config: {} },
        { id: "step_b", type: "delay", version: 1, position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [
        { id: "e_0", source: "trigger_1", sourceHandle: "output", target: "step_a", targetHandle: "input" },
        { id: "e_1", source: "step_a", sourceHandle: "output", target: "step_b", targetHandle: "input" },
        { id: "e_2", source: "step_b", sourceHandle: "output", target: "step_a", targetHandle: "input" },
      ],
    });
    expect(cycle.valid).toBe(false);
    expect(cycle.errors.some((e) => e.code === "GRAPH_CYCLE_DETECTED")).toBe(true);
  });

  it("enforces max node limits", () => {
    const nodes = Array.from({ length: 101 }, (_, i) => ({
      id: `node_${i}`,
      type: "transform",
      version: 1,
      position: { x: i * 10, y: 0 },
      config: {},
    }));
    const result = validateWorkflowGraph({ schemaVersion: "1.0", nodes, edges: [] });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "GRAPH_LIMIT_EXCEEDED")).toBe(true);
  });

  it("warns on unreachable nodes", () => {
    const result = validateWorkflowGraph({
      ...validLinearGraph,
      nodes: [
        ...validLinearGraph.nodes,
        { id: "orphan_1", type: "delay", version: 1, position: { x: 900, y: 400 }, config: {} },
      ],
    });
    expect(result.valid).toBe(true);
    expect(result.warnings.some((w) => w.code === "NODE_UNREACHABLE" && w.nodeId === "orphan_1")).toBe(true);
  });

  it("rejects multiple triggers in execute mode", () => {
    const result = validateWorkflowGraph(
      {
        schemaVersion: "1.0",
        nodes: [
          { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
          { id: "t_2", type: "webhook_trigger", version: 1, position: { x: 0, y: 100 }, config: {} },
        ],
        edges: [],
      },
      { mode: "execute" },
    );
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "MULTIPLE_TRIGGERS")).toBe(true);
  });

  it("canonicalizeJson is key-order independent", () => {
    expect(canonicalizeJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalizeJson({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});
