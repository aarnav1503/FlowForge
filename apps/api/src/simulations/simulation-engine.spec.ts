import { describe, expect, it, vi } from "vitest";
import { createCoreNodeRegistry } from "@flowforge/node-sdk/manifest";
import { simulationStartSchema } from "@flowforge/shared";
import { createCoreSimulationRegistry } from "./core-node-simulators";
import { SimulationEngine } from "./simulation-engine";
import { SimulationNodeRegistry } from "./simulation-node-registry";

describe("Phase 7 SimulationEngine (Unit & Strict Isolation)", () => {
  it("simulates all 7 canonical nodes deterministically with branch skipping, fast-forward delay, and ANY_ACTIVE merge", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("SECURITY VIOLATION: real fetch must never be called during simulation!");
    });
    try {
      const engine = new SimulationEngine();
      const graph = {
        schemaVersion: "1.0",
        nodes: [
          { id: "w_1", type: "webhook_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
          {
            id: "http_1",
            type: "http_request",
            version: 1,
            position: { x: 200, y: 0 },
            config: {
              method: "POST",
              url: "https://api.example.com/score",
              headers: {},
              queryParams: {},
              bodyType: "json",
              body: { orderId: "{{trigger.body.orderId}}" },
              failOnHttpError: true,
              followRedirects: true,
              maxRedirects: 5,
              timeoutMs: 30_000,
              allowUnsafeRetry: false,
            },
          },
          {
            id: "cond_1",
            type: "condition",
            version: 1,
            position: { x: 400, y: 0 },
            config: {
              combinator: "and",
              rules: [{ left: "{{nodes.http_1.output.body.score}}", operator: "gte", right: 80 }],
            },
          },
          {
            id: "delay_high",
            type: "delay",
            version: 1,
            position: { x: 600, y: -80 },
            config: { duration: 1, unit: "hours" },
          },
          {
            id: "tx_high",
            type: "transform",
            version: 1,
            position: { x: 800, y: -80 },
            config: {
              mode: "replace",
              mappings: [
                { targetKey: "tier", valueType: "literal", value: "priority" },
                { targetKey: "score", valueType: "template", value: "{{nodes.http_1.output.body.score}}" },
              ],
            },
          },
          {
            id: "tx_low",
            type: "transform",
            version: 1,
            position: { x: 600, y: 80 },
            config: {
              mode: "replace",
              mappings: [{ targetKey: "tier", valueType: "literal", value: "standard" }],
            },
          },
          {
            id: "merge_1",
            type: "merge",
            version: 1,
            position: { x: 1000, y: 0 },
            config: { joinPolicy: "ANY_ACTIVE", outputMode: "shallow_merge" },
          },
        ],
        edges: [
          { id: "e1", source: "w_1", sourceHandle: "output", target: "http_1", targetHandle: "input" },
          { id: "e2", source: "http_1", sourceHandle: "output", target: "cond_1", targetHandle: "input" },
          { id: "e3", source: "cond_1", sourceHandle: "true", target: "delay_high", targetHandle: "input" },
          { id: "e4", source: "delay_high", sourceHandle: "output", target: "tx_high", targetHandle: "input" },
          { id: "e5", source: "cond_1", sourceHandle: "false", target: "tx_low", targetHandle: "input" },
          { id: "e6", source: "tx_high", sourceHandle: "output", target: "merge_1", targetHandle: "input_a" },
          { id: "e7", source: "tx_low", sourceHandle: "output", target: "merge_1", targetHandle: "input_b" },
        ],
      };

      const startedMs = Date.now();
      const outcome = await engine.run({
        simulationId: "00000000-0000-0000-0000-000000000001",
        workspaceId: "00000000-0000-0000-0000-000000000002",
        workflowId: "00000000-0000-0000-0000-000000000003",
        workflowVersionId: "00000000-0000-0000-0000-000000000004",
        graphJson: graph,
        triggerInput: {
          method: "POST",
          headers: { authorization: "Bearer secret-webhook-token", "content-type": "application/json" },
          body: { orderId: "ORD-77" },
        },
        httpFixtures: [
          {
            nodeId: "http_1",
            status: 200,
            headers: { "x-api-key": "should-redact", "content-type": "application/json" },
            body: { score: 92, apiKey: "nested-secret" },
          },
        ],
        options: { failFast: false, strictExpressions: true },
      });
      const elapsedMs = Date.now() - startedMs;

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(elapsedMs).toBeLessThan(1000); // 1-hour delay MUST fast-forward immediately!
      expect(outcome.status).toBe("COMPLETED");
      expect(outcome.completedNodes).toBe(6);
      expect(outcome.skippedNodes).toBe(1);
      expect(outcome.failedNodes).toBe(0);

      const byId = new Map(outcome.nodeResults.map((n) => [n.nodeId, n]));
      expect(byId.get("cond_1")?.selectedBranch).toBe("true");
      expect(byId.get("tx_low")?.status).toBe("SKIPPED");
      expect(byId.get("delay_high")?.simulatedDelayMs).toBe(3_600_000);
      expect(byId.get("delay_high")?.mocked).toBe(true);
      expect(byId.get("merge_1")?.output).toEqual({ tier: "priority", score: 92 });

      // Redaction check on webhook and HTTP mock headers/body.
      const whOut = byId.get("w_1")?.output as { headers: Record<string, string> };
      expect(whOut.headers.authorization).toBe("[REDACTED]");
      const httpOut = byId.get("http_1")?.output as {
        headers: Record<string, string>;
        body: Record<string, unknown>;
      };
      expect(httpOut.headers["x-api-key"]).toBe("[REDACTED]");
      expect(httpOut.body.apiKey).toBe("[REDACTED]");

      // Warnings distinguish mocked HTTP, webhook, and fast-forwarded delay.
      const warningCodes = new Set(outcome.warnings.map((w) => w.code));
      expect(warningCodes.has("SIM_WEBHOOK_MOCKED")).toBe(true);
      expect(warningCodes.has("SIM_HTTP_MOCKED")).toBe(true);
      expect(warningCodes.has("SIM_DELAY_FAST_FORWARDED")).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("supports ALL_ACTIVE merge skipping when any incoming branch is inactive", async () => {
    const engine = new SimulationEngine();
    const graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "c_1",
          type: "condition",
          version: 1,
          position: { x: 200, y: 0 },
          config: { combinator: "and", rules: [{ left: "{{trigger.body.ok}}", operator: "is_true" }] },
        },
        { id: "tx_a", type: "transform", version: 1, position: { x: 400, y: -50 }, config: { mode: "replace", mappings: [{ targetKey: "branch", valueType: "literal", value: "a" }] } },
        { id: "tx_b", type: "transform", version: 1, position: { x: 400, y: 50 }, config: { mode: "replace", mappings: [{ targetKey: "branch", valueType: "literal", value: "b" }] } },
        { id: "m_1", type: "merge", version: 1, position: { x: 600, y: 0 }, config: { joinPolicy: "ALL_ACTIVE", outputMode: "keyed" } },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "c_1", targetHandle: "input" },
        { id: "e2", source: "c_1", sourceHandle: "true", target: "tx_a", targetHandle: "input" },
        { id: "e3", source: "c_1", sourceHandle: "false", target: "tx_b", targetHandle: "input" },
        { id: "e4", source: "tx_a", sourceHandle: "output", target: "m_1", targetHandle: "input_a" },
        { id: "e5", source: "tx_b", sourceHandle: "output", target: "m_1", targetHandle: "input_b" },
      ],
    };

    const outcome = await engine.run({
      simulationId: "sim-all-active",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      graphJson: graph,
      triggerInput: { ok: true },
      httpFixtures: [],
      options: { failFast: false, strictExpressions: true },
    });

    expect(outcome.status).toBe("COMPLETED");
    const mergeNode = outcome.nodeResults.find((n) => n.nodeId === "m_1");
    expect(mergeNode?.status).toBe("SKIPPED");
    expect(mergeNode?.skipReason).toBe("UPSTREAM_BRANCH_INACTIVE");
  });

  it("fails explicitly when http_request has no mock fixture and handles simulated 4xx/5xx error statuses", async () => {
    const engine = new SimulationEngine();
    const graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        {
          id: "h_1",
          type: "http_request",
          version: 1,
          position: { x: 200, y: 0 },
          config: { method: "GET", url: "https://example.com/data", failOnHttpError: true },
        },
        {
          id: "h_2",
          type: "http_request",
          version: 1,
          position: { x: 400, y: 0 },
          config: { method: "GET", url: "https://example.com/other", failOnHttpError: false },
        },
      ],
      edges: [
        { id: "e1", source: "t_1", sourceHandle: "output", target: "h_1", targetHandle: "input" },
        { id: "e2", source: "t_1", sourceHandle: "output", target: "h_2", targetHandle: "input" },
      ],
    };

    // Missing fixture on h_1; 503 allowed on h_2 (failOnHttpError: false).
    const res = await engine.run({
      simulationId: "sim-http-missing",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      graphJson: graph,
      triggerInput: {},
      httpFixtures: [{ nodeId: "h_2", status: 503, headers: {}, body: { retry: true } }],
      options: { failFast: false, strictExpressions: true },
    });

    expect(res.status).toBe("FAILED");
    const byId = new Map(res.nodeResults.map((n) => [n.nodeId, n]));
    expect(byId.get("h_1")?.status).toBe("FAILED");
    expect(byId.get("h_1")?.errorCode).toBe("SIM_HTTP_MOCK_MISSING");
    expect(byId.get("h_2")?.status).toBe("COMPLETED");
  });

  it("returns structured UNSUPPORTED error when a node lacks a simulation handler instead of falling back", async () => {
    const manifestRegistry = createCoreNodeRegistry();
    const emptyRegistry = new SimulationNodeRegistry(manifestRegistry);
    // Register only manual_trigger; leave transform unregistered.
    const core = createCoreSimulationRegistry();
    emptyRegistry.register(core.get("manual_trigger", 1)!);

    const engine = new SimulationEngine(emptyRegistry);
    const graph = {
      schemaVersion: "1.0",
      nodes: [
        { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
        { id: "tx_1", type: "transform", version: 1, position: { x: 200, y: 0 }, config: { mode: "replace", mappings: [] } },
      ],
      edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" }],
    };

    const res = await engine.run({
      simulationId: "sim-unsupported",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      graphJson: graph,
      triggerInput: {},
      httpFixtures: [],
      options: { failFast: false, strictExpressions: true },
    });

    expect(res.status).toBe("FAILED");
    expect(res.unsupportedNodes).toBe(1);
    const tx = res.nodeResults.find((n) => n.nodeId === "tx_1");
    expect(tx?.status).toBe("UNSUPPORTED");
    expect(tx?.errorCode).toBe("SIMULATION_NODE_UNSUPPORTED");
  });

  it("rejects invalid graphs, unsafe prototype paths, duplicate/oversized fixtures, and respects cancellation", async () => {
    const engine = new SimulationEngine();

    const invalidGraph = await engine.run({
      simulationId: "sim-invalid",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      graphJson: { schemaVersion: "1.0", nodes: [{ id: "bad", type: "unknown", version: 1, position: { x: 0, y: 0 }, config: {} }], edges: [] },
      triggerInput: {},
      httpFixtures: [],
      options: { failFast: false, strictExpressions: true },
    });
    expect(invalidGraph.status).toBe("FAILED");
    expect(invalidGraph.errorCode).toBe("WORKFLOW_VALIDATION_FAILED");

    const protoOutcome = await engine.run({
      simulationId: "sim-proto",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      graphJson: {
        schemaVersion: "1.0",
        nodes: [
          { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
          {
            id: "tx_1",
            type: "transform",
            version: 1,
            position: { x: 200, y: 0 },
            config: {
              mode: "replace",
              mappings: [{ targetKey: "__proto__.polluted", valueType: "literal", value: true }],
            },
          },
        ],
        edges: [{ id: "e1", source: "t_1", sourceHandle: "output", target: "tx_1", targetHandle: "input" }],
      },
      triggerInput: {},
      httpFixtures: [],
      options: { failFast: false, strictExpressions: true },
    });
    expect(protoOutcome.status).toBe("FAILED");

    const cancelled = await engine.run({
      simulationId: "sim-cancel",
      workspaceId: "ws-1",
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      graphJson: {
        schemaVersion: "1.0",
        nodes: [{ id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} }],
        edges: [],
      },
      triggerInput: {},
      httpFixtures: [],
      options: { failFast: false, strictExpressions: true },
      isCancelled: () => true,
    });
    expect(cancelled.status).toBe("CANCELLED");

    // DTO fixture validation rejects duplicate nodeIds, oversized bodies, and unsafe keys.
    expect(
      simulationStartSchema.safeParse({
        httpFixtures: [
          { nodeId: "h1", status: 200, body: {} },
          { nodeId: "h1", status: 200, body: {} },
        ],
      }).success,
    ).toBe(false);
    expect(
      simulationStartSchema.safeParse({
        httpFixtures: [{ nodeId: "h1", status: 200, body: "x".repeat(70_000) }],
      }).success,
    ).toBe(false);
    expect(
      simulationStartSchema.safeParse({
        triggerInput: JSON.parse('{"__proto__":{"polluted":true}}'),
      }).success,
    ).toBe(false);
  });
});
