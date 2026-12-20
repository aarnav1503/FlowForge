import { describe, expect, it } from "vitest";
import { z } from "zod";
import { validateWorkflowGraph } from "@flowforge/workflow-schema";
import * as manifestEntry from "./manifest.js";
import {
  CORE_NODE_MANIFESTS,
  NodeManifestRegistry,
  NodeRegistryError,
  arePortDataTypesCompatible,
  createCoreNodeRegistry,
  manualTriggerManifest,
  validateNodeManifest,
  type NodeManifest,
} from "./manifest.js";
import { NodeExecutionError, NodeRuntimeRegistry } from "./runtime.js";

describe("@flowforge/node-sdk — browser-safe isolation", () => {
  it("never exports server-only runtime symbols from @flowforge/node-sdk/manifest", () => {
    const exportedKeys = Object.keys(manifestEntry);
    expect(exportedKeys).not.toContain("NodeRuntimeRegistry");
    expect(exportedKeys).not.toContain("NodeExecutionError");
    expect(exportedKeys).not.toContain("execute");
    expect(exportedKeys).not.toContain("simulate");
  });

  it("serializes all 7 core manifests with zero function leakage", () => {
    const registry = createCoreNodeRegistry();
    const list = registry.toSerializableList();
    expect(list).toHaveLength(7);

    const json = JSON.stringify(list);
    expect(json).not.toContain("configSchema");
    for (const item of list) {
      expect("execute" in item).toBe(false);
      expect("simulate" in item).toBe(false);
      expect(typeof item.configJsonSchema).toBe("object");
    }
  });
});

describe("@flowforge/node-sdk — NodeManifestRegistry", () => {
  it("registers all 7 expected core nodes in deterministic order", () => {
    const registry = createCoreNodeRegistry();
    const types = registry.list().map((m) => m.type);
    expect(types).toEqual([
      "manual_trigger",
      "webhook_trigger",
      "http_request",
      "condition",
      "transform",
      "delay",
      "merge",
    ]);
    // Calling twice yields identical ordering.
    expect(registry.list().map((m) => `${m.type}@${m.version}`)).toEqual(
      registry.list().map((m) => `${m.type}@${m.version}`),
    );
  });

  it("rejects duplicate (type, version) registration", () => {
    const registry = createCoreNodeRegistry();
    expect(() => registry.register(manualTriggerManifest)).toThrowError(NodeRegistryError);
    try {
      registry.register(manualTriggerManifest);
    } catch (err) {
      expect((err as NodeRegistryError).code).toBe("DUPLICATE_NODE_REGISTRATION");
    }
  });

  it("rejects invalid manifests and manifests containing runtime handlers", () => {
    const badManifest = {
      ...manualTriggerManifest,
      type: "Bad-Type",
      inputs: [{ id: "in_1", label: "Req", dataType: "any", required: true }],
      execute: async () => ({ status: "succeeded", output: {} }),
    } as unknown as NodeManifest;

    const errors = validateNodeManifest(badManifest);
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(errors.some((e) => e.includes("snake_case"))).toBe(true);
    expect(errors.some((e) => e.includes("Trigger nodes"))).toBe(true);
    expect(errors.some((e) => e.includes("runtime handlers"))).toBe(true);

    const registry = new NodeManifestRegistry();
    expect(() => registry.register(badManifest)).toThrowError(NodeRegistryError);
  });

  it("resolves versions, filters by category, handles deprecation, and rejects unknown nodes", () => {
    const registry = createCoreNodeRegistry();
    expect(registry.list({ category: "trigger" }).map((m) => m.type)).toEqual([
      "manual_trigger",
      "webhook_trigger",
    ]);
    expect(registry.list({ category: "flow" }).map((m) => m.type)).toEqual(["delay", "merge"]);

    registry.register({
      ...manualTriggerManifest,
      version: 2,
      deprecation: { deprecated: true, reason: "Test deprecated v2" },
    });

    expect(registry.getVersions("manual_trigger")).toEqual([1, 2]);
    expect(registry.list({ category: "trigger" }).map((m) => `${m.type}@${m.version}`)).toEqual([
      "manual_trigger@1",
      "webhook_trigger@1",
    ]);
    expect(
      registry
        .list({ category: "trigger", includeDeprecated: true })
        .map((m) => `${m.type}@${m.version}`),
    ).toEqual(["manual_trigger@1", "manual_trigger@2", "webhook_trigger@1"]);

    expect(() => registry.getOrThrow("unknown_node", 1)).toThrow(/Unknown node type/);
    expect(() => registry.getOrThrow("delay", 99)).toThrow(/does not support version 99/);
  });

  it("integrates directly with @flowforge/workflow-schema validation", () => {
    const registry = createCoreNodeRegistry();
    const result = validateWorkflowGraph(
      {
        schemaVersion: "1.0",
        nodes: [
          { id: "t_1", type: "manual_trigger", version: 1, position: { x: 0, y: 0 }, config: {} },
          { id: "m_1", type: "merge", version: 1, position: { x: 250, y: 0 }, config: {} },
        ],
        edges: [
          {
            id: "e_1",
            source: "t_1",
            sourceHandle: "output",
            target: "m_1",
            targetHandle: "input_a",
          },
        ],
      },
      { mode: "execute", knownNodes: registry.toKnownNodePortSpecs() },
    );
    expect(result.valid).toBe(true);
  });
});

describe("@flowforge/node-sdk — 7 core nodes config & port validation", () => {
  const registry = createCoreNodeRegistry();

  it("validates defaultConfig for every registered core node", () => {
    for (const manifest of CORE_NODE_MANIFESTS) {
      const result = registry.validateNodeConfig(
        manifest.type,
        manifest.version,
        manifest.defaultConfig,
      );
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    }
  });

  it("applies defaults and rejects unknown config fields & prototype pollution", () => {
    const normalized = registry.validateNodeConfig("merge", 1, {});
    expect(normalized.valid).toBe(true);
    expect(normalized.normalizedConfig).toEqual({
      joinPolicy: "ANY_ACTIVE",
      outputMode: "keyed",
    });

    const unknownField = registry.validateNodeConfig("manual_trigger", 1, { evilExtra: true });
    expect(unknownField.valid).toBe(false);
    expect(unknownField.errors[0]?.code).toBe("NODE_CONFIG_INVALID");

    const protoObj = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    const polluted = registry.validateNodeConfig("http_request", 1, protoObj);
    expect(polluted.valid).toBe(false);
    expect(polluted.errors.some((e) => e.code === "FORBIDDEN_CONFIG_KEY")).toBe(true);

    const transformProto = registry.validateNodeConfig("transform", 1, {
      mappings: [{ targetKey: "a.__proto__.x", valueType: "literal", value: 1 }],
    });
    expect(transformProto.valid).toBe(false);
  });

  it("enforces node-specific rules (http URL scheme, delay bounds, condition depth, webhook method)", () => {
    expect(
      registry.validateNodeConfig("http_request", 1, { url: "file:///etc/passwd" }).valid,
    ).toBe(false);
    expect(
      registry.validateNodeConfig("http_request", 1, {
        method: "POST",
        url: "https://example.com/hook",
      }).valid,
    ).toBe(true);
    expect(
      registry.validateNodeConfig("http_request", 1, { url: "{{trigger.body.callbackUrl}}" }).valid,
    ).toBe(true);

    expect(registry.validateNodeConfig("delay", 1, { duration: 50, unit: "ms" }).valid).toBe(false);
    expect(registry.validateNodeConfig("delay", 1, { duration: 25, unit: "hours" }).valid).toBe(
      false,
    );
    expect(registry.validateNodeConfig("delay", 1, { duration: 2, unit: "minutes" }).valid).toBe(
      true,
    );

    const deepCondition = {
      combinator: "and",
      rules: [
        {
          combinator: "or",
          rules: [
            {
              combinator: "and",
              rules: [
                {
                  combinator: "or",
                  rules: [{ left: 1, operator: "eq", right: 1 }],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(registry.validateNodeConfig("condition", 1, deepCondition).valid).toBe(false);

    expect(
      registry.validateNodeConfig("webhook_trigger", 1, { expectedMethod: "DELETE" }).valid,
    ).toBe(false);
  });

  it("validates port existence and data type compatibility", () => {
    expect(arePortDataTypesCompatible("trigger_payload", "json")).toBe(true);
    expect(arePortDataTypesCompatible("http_response", "object")).toBe(true);
    expect(arePortDataTypesCompatible("string", "number")).toBe(false);

    const validConn = registry.validateConnection({
      sourceType: "manual_trigger",
      sourceVersion: 1,
      sourceHandle: "output",
      targetType: "condition",
      targetVersion: 1,
      targetHandle: "input",
    });
    expect(validConn.valid).toBe(true);

    const badPort = registry.validateConnection({
      sourceType: "condition",
      sourceVersion: 1,
      sourceHandle: "maybe",
      targetType: "merge",
      targetVersion: 1,
      targetHandle: "input_a",
    });
    expect(badPort.valid).toBe(false);
    expect(badPort.errors[0]?.code).toBe("EDGE_INVALID_PORT");

    // Verify incompatible port type rejection with custom strict manifests.
    const strictReg = new NodeManifestRegistry();
    strictReg.register({
      ...manualTriggerManifest,
      type: "num_source",
      isTrigger: false,
      outputs: [{ id: "out", label: "Number", dataType: "number" }],
      configSchema: z.object({}).strict(),
      defaultConfig: {},
    });
    strictReg.register({
      ...manualTriggerManifest,
      type: "bool_sink",
      isTrigger: false,
      inputs: [{ id: "in", label: "Bool", dataType: "boolean" }],
      outputs: [],
      configSchema: z.object({}).strict(),
      defaultConfig: {},
    });

    const incompatible = strictReg.validateConnection({
      sourceType: "num_source",
      sourceVersion: 1,
      sourceHandle: "out",
      targetType: "bool_sink",
      targetVersion: 1,
      targetHandle: "in",
    });
    expect(incompatible.valid).toBe(false);
    expect(incompatible.errors[0]?.code).toBe("EDGE_INCOMPATIBLE_PORT_TYPE");
  });
});

describe("@flowforge/node-sdk/runtime — contract isolation", () => {
  it("constructs NodeExecutionError and isolates runtime handlers from manifest registry", () => {
    const err = new NodeExecutionError("HTTP_TIMEOUT", "Request timed out", {
      retryable: true,
      category: "timeout",
    });
    expect(err.code).toBe("HTTP_TIMEOUT");
    expect(err.options.retryable).toBe(true);

    const runtimeRegistry = new NodeRuntimeRegistry();
    runtimeRegistry.register({
      manifest: manualTriggerManifest,
      execute: async () => ({ status: "succeeded", output: { ok: true } }),
      simulate: async () => ({ status: "succeeded", output: { ok: true } }),
    });

    const safeManifest = runtimeRegistry.getManifestRegistry().toSerializable("manual_trigger", 1);
    expect("execute" in safeManifest).toBe(false);
    expect("simulate" in safeManifest).toBe(false);
    expect(typeof runtimeRegistry.getRuntime("manual_trigger", 1).execute).toBe("function");
  });
});
