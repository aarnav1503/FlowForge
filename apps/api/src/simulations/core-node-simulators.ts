import {
  evaluateConditionConfig,
  hasForbiddenPathSegment,
} from "@flowforge/node-sdk/evaluators";
import {
  createCoreNodeRegistry,
  type ConditionConfig,
  type DelayConfig,
  type HttpRequestConfig,
  type ManualTriggerConfig,
  type MergeConfig,
  type TransformConfig,
  type WebhookTriggerConfig,
} from "@flowforge/node-sdk/manifest";
import {
  redactSensitiveValue,
  resolveExpressionValue,
  WORKFLOW_LIMITS,
  type ExpressionContext,
} from "@flowforge/shared";
import {
  SimulationNodeRegistry,
  type SimulationNodeContext,
  type SimulationNodeOutcome,
} from "./simulation-node-registry";

const DELAY_UNIT_MS: Record<DelayConfig["unit"], number> = {
  ms: 1,
  seconds: 1_000,
  minutes: 60_000,
  hours: 3_600_000,
};

function buildExpressionContext(ctx: SimulationNodeContext): ExpressionContext {
  const nodes: Record<string, { output: unknown }> = {};
  for (const [nodeId, output] of Object.entries(ctx.ancestorOutputs)) {
    nodes[nodeId] = { output };
  }

  const triggerObj =
    ctx.triggerInput && typeof ctx.triggerInput === "object" && !Array.isArray(ctx.triggerInput)
      ? (ctx.triggerInput as Record<string, unknown>)
      : undefined;
  const normalizedTrigger =
    triggerObj && "body" in triggerObj ? triggerObj : { body: ctx.triggerInput };

  return {
    trigger: normalizedTrigger,
    nodes,
    execution: {
      id: ctx.simulationId,
      startedAt: ctx.simulatedAt,
      mode: "simulation",
    },
  };
}

function setSafeNestedProperty(
  target: Record<string, unknown>,
  dotPath: string,
  value: unknown,
): { ok: true } | { ok: false; error: string } {
  if (hasForbiddenPathSegment(dotPath)) {
    return {
      ok: false,
      error: `Forbidden prototype key in targetKey "${dotPath}".`,
    };
  }
  const parts = dotPath
    .split(".")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, error: "targetKey must not be empty." };
  }
  let cursor = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (
      !Object.prototype.hasOwnProperty.call(cursor, key) ||
      typeof cursor[key] !== "object" ||
      cursor[key] === null ||
      Array.isArray(cursor[key])
    ) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]!] = value;
  return { ok: true };
}

/**
 * Builds the isolated core SimulationNodeRegistry for all 7 canonical v1 nodes.
 * Imports ONLY browser-safe manifests and pure evaluators — NEVER production
 * HTTP runtime adapters, SSRF guards, credentials, BullMQ, or network clients.
 */
export function createCoreSimulationRegistry(): SimulationNodeRegistry {
  const manifestRegistry = createCoreNodeRegistry();
  const registry = new SimulationNodeRegistry(manifestRegistry);

  // A. manual_trigger
  registry.register<ManualTriggerConfig>({
    type: "manual_trigger",
    version: 1,
    manifest: manifestRegistry.getOrThrow("manual_trigger", 1) as never,
    async simulate(config, ctx): Promise<SimulationNodeOutcome> {
      const body =
        ctx.triggerInput && typeof ctx.triggerInput === "object" && !Array.isArray(ctx.triggerInput)
          ? redactSensitiveValue(ctx.triggerInput)
          : config.samplePayload;
      return {
        status: "COMPLETED",
        output: {
          triggeredAt: ctx.simulatedAt,
          source: "manual",
          simulated: true,
          body,
        },
        activeHandles: ["output"],
        mocked: true,
      };
    },
  });

  // B. webhook_trigger (strictly mock payload; never activates endpoints or checks secrets)
  registry.register<WebhookTriggerConfig>({
    type: "webhook_trigger",
    version: 1,
    manifest: manifestRegistry.getOrThrow("webhook_trigger", 1) as never,
    async simulate(_config, ctx): Promise<SimulationNodeOutcome> {
      const triggerObj =
        ctx.triggerInput && typeof ctx.triggerInput === "object" && !Array.isArray(ctx.triggerInput)
          ? (ctx.triggerInput as Record<string, unknown>)
          : { body: ctx.triggerInput };
      const sanitizedHeaders = redactSensitiveValue(triggerObj.headers ?? {});
      const sanitizedBody = redactSensitiveValue(
        "body" in triggerObj ? triggerObj.body : triggerObj,
      );
      ctx.emitWarning({
        code: "SIM_WEBHOOK_MOCKED",
        severity: "info",
        nodeId: ctx.nodeId,
        message: "Webhook trigger simulated with supplied payload; no live endpoint or secret used.",
      });
      return {
        status: "COMPLETED",
        output: {
          receivedAt: ctx.simulatedAt,
          method: typeof triggerObj.method === "string" ? triggerObj.method : "POST",
          path: typeof triggerObj.path === "string" ? triggerObj.path : "/simulated-webhook",
          headers: sanitizedHeaders,
          query: triggerObj.query ?? {},
          body: sanitizedBody,
          simulated: true,
        },
        activeHandles: ["output"],
        mocked: true,
      };
    },
  });

  // C. http_request (strictly mock-fixture only; NEVER performs any network call)
  registry.register<HttpRequestConfig>({
    type: "http_request",
    version: 1,
    manifest: manifestRegistry.getOrThrow("http_request", 1) as never,
    async simulate(config, ctx): Promise<SimulationNodeOutcome> {
      const fixture = ctx.httpFixtureByNodeId.get(ctx.nodeId);
      if (!fixture) {
        return {
          status: "FAILED",
          errorCode: "SIM_HTTP_MOCK_MISSING",
          errorMessage: `No mock HTTP response fixture was provided for node "${ctx.nodeId}". Simulation never performs real HTTP requests.`,
          metadata: { method: config.method, configuredUrl: config.url },
        };
      }

      const exprCtx = buildExpressionContext(ctx);
      let resolvedUrl = config.url;
      if (config.url) {
        try {
          resolvedUrl = String(
            resolveExpressionValue(config.url, exprCtx, { strict: ctx.strictExpressions }),
          );
        } catch (err) {
          return {
            status: "FAILED",
            errorCode: "EXPRESSION_ERROR",
            errorMessage:
              err instanceof Error ? err.message : "Failed to resolve HTTP request URL template.",
          };
        }
      }

      const redactedHeaders = redactSensitiveValue(fixture.headers) as Record<string, string>;
      const redactedBody = redactSensitiveValue(fixture.body);

      ctx.emitWarning({
        code: "SIM_HTTP_MOCKED",
        severity: "info",
        nodeId: ctx.nodeId,
        message: `Simulated ${config.method} request using mock fixture (status ${fixture.status}); no external HTTP request was made.`,
      });

      const simulatedResponse = {
        status: fixture.status,
        statusText: fixture.statusText ?? (fixture.status >= 400 ? "Simulated Error" : "OK"),
        url: resolvedUrl,
        method: config.method,
        headers: redactedHeaders,
        body: redactedBody,
        durationMs: 0,
        byteLength: Buffer.byteLength(JSON.stringify(redactedBody) ?? "null", "utf8"),
        simulated: true,
      };

      if (config.failOnHttpError && fixture.status >= 400) {
        return {
          status: "FAILED",
          errorCode: `SIM_HTTP_${fixture.status}`,
          errorMessage: `Simulated HTTP request returned status ${fixture.status}.`,
          metadata: { status: fixture.status, mocked: true, url: resolvedUrl },
        };
      }

      return {
        status: "COMPLETED",
        output: simulatedResponse,
        activeHandles: ["output"],
        mocked: true,
        metadata: { method: config.method, status: fixture.status, mocked: true },
      };
    },
  });

  // D. condition (reuses exact pure evaluator — zero eval / dynamic code)
  registry.register<ConditionConfig>({
    type: "condition",
    version: 1,
    manifest: manifestRegistry.getOrThrow("condition", 1) as never,
    async simulate(config, ctx): Promise<SimulationNodeOutcome> {
      const exprCtx = buildExpressionContext(ctx);
      let evaluated: { result: boolean; matchedBranch: "true" | "false" };
      try {
        evaluated = evaluateConditionConfig(config, exprCtx);
      } catch (err) {
        return {
          status: "FAILED",
          errorCode: "CONDITION_EVAL_ERROR",
          errorMessage: err instanceof Error ? err.message : "Condition evaluation failed.",
        };
      }
      return {
        status: "COMPLETED",
        output: { ...evaluated, simulated: true },
        activeHandles: [evaluated.matchedBranch],
        selectedBranch: evaluated.matchedBranch,
        metadata: { result: evaluated.result, matchedBranch: evaluated.matchedBranch },
      };
    },
  });

  // E. transform (reuses safe expression resolver + prototype guards)
  registry.register<TransformConfig>({
    type: "transform",
    version: 1,
    manifest: manifestRegistry.getOrThrow("transform", 1) as never,
    async simulate(config, ctx): Promise<SimulationNodeOutcome> {
      const exprCtx = buildExpressionContext(ctx);
      const base: Record<string, unknown> = {};

      if (config.mode === "merge") {
        // Deterministic ordering by upstream node ID.
        for (const nodeId of Object.keys(ctx.upstreamOutputs).sort()) {
          const val = ctx.upstreamOutputs[nodeId];
          if (val && typeof val === "object" && !Array.isArray(val)) {
            for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
              if (!hasForbiddenPathSegment(k)) {
                base[k] = v;
              }
            }
          }
        }
      }

      for (const mapping of config.mappings) {
        let resolved: unknown;
        if (mapping.valueType === "template") {
          try {
            resolved = resolveExpressionValue(mapping.value, exprCtx, {
              strict: ctx.strictExpressions,
            });
          } catch (err) {
            return {
              status: "FAILED",
              errorCode: "EXPRESSION_ERROR",
              errorMessage:
                err instanceof Error
                  ? err.message
                  : `Failed to resolve mapping "${mapping.targetKey}".`,
            };
          }
        } else {
          resolved = mapping.value;
        }
        const assigned = setSafeNestedProperty(base, mapping.targetKey, resolved);
        if (!assigned.ok) {
          return {
            status: "FAILED",
            errorCode: "FORBIDDEN_CONFIG_KEY",
            errorMessage: assigned.error,
          };
        }
      }

      return {
        status: "COMPLETED",
        output: base,
        activeHandles: ["output"],
      };
    },
  });

  // F. delay (fast-forward immediately; NEVER waits or schedules BullMQ delayed jobs)
  registry.register<DelayConfig>({
    type: "delay",
    version: 1,
    manifest: manifestRegistry.getOrThrow("delay", 1) as never,
    async simulate(config, ctx): Promise<SimulationNodeOutcome> {
      const totalMs = Math.round(config.duration * DELAY_UNIT_MS[config.unit]);
      if (totalMs < WORKFLOW_LIMITS.minDelayMs || totalMs > WORKFLOW_LIMITS.maxDelayMs) {
        return {
          status: "FAILED",
          errorCode: "DELAY_OUT_OF_RANGE",
          errorMessage: `Delay duration ${totalMs}ms is outside allowed bounds (${WORKFLOW_LIMITS.minDelayMs}ms - ${WORKFLOW_LIMITS.maxDelayMs}ms).`,
        };
      }
      ctx.emitWarning({
        code: "SIM_DELAY_FAST_FORWARDED",
        severity: "info",
        nodeId: ctx.nodeId,
        message: `Delay of ${totalMs}ms fast-forwarded immediately during simulation (no real wait or scheduled job).`,
      });
      return {
        status: "COMPLETED",
        output: {
          delayedMs: totalMs,
          simulatedDelayMs: totalMs,
          fastForwarded: true,
          simulated: true,
        },
        activeHandles: ["output"],
        simulatedDelayMs: totalMs,
        mocked: true,
      };
    },
  });

  // G. merge (honors ANY_ACTIVE and ALL_ACTIVE deterministically)
  registry.register<MergeConfig>({
    type: "merge",
    version: 1,
    manifest: manifestRegistry.getOrThrow("merge", 1) as never,
    async simulate(config, ctx): Promise<SimulationNodeOutcome> {
      const sortedNodeIds = Object.keys(ctx.upstreamOutputs).sort();
      if (config.outputMode === "array") {
        return {
          status: "COMPLETED",
          output: {
            joinPolicy: config.joinPolicy,
            items: sortedNodeIds.map((id) => ctx.upstreamOutputs[id]),
          },
          activeHandles: ["output"],
          metadata: { joinPolicy: config.joinPolicy, outputMode: config.outputMode },
        };
      }
      if (config.outputMode === "shallow_merge") {
        const merged: Record<string, unknown> = {};
        for (const id of sortedNodeIds) {
          const val = ctx.upstreamOutputs[id];
          if (val && typeof val === "object" && !Array.isArray(val)) {
            for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
              if (!hasForbiddenPathSegment(k)) {
                merged[k] = v;
              }
            }
          }
        }
        return {
          status: "COMPLETED",
          output: merged,
          activeHandles: ["output"],
          metadata: { joinPolicy: config.joinPolicy, outputMode: config.outputMode },
        };
      }

      const keyed: Record<string, unknown> = {};
      for (const id of sortedNodeIds) {
        keyed[id] = ctx.upstreamOutputs[id];
      }
      return {
        status: "COMPLETED",
        output: keyed,
        activeHandles: ["output"],
        metadata: { joinPolicy: config.joinPolicy, outputMode: config.outputMode },
      };
    },
  });

  return registry;
}
