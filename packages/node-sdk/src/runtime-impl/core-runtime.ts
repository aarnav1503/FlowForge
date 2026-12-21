import {
  resolveExpressionValue,
  type ExpressionContext,
} from "@flowforge/shared";
import { conditionManifest, type ConditionConfig } from "../core-nodes/condition.js";
import { delayManifest, type DelayConfig } from "../core-nodes/delay.js";
import { httpRequestManifest, type HttpRequestConfig } from "../core-nodes/http-request.js";
import { manualTriggerManifest, type ManualTriggerConfig } from "../core-nodes/manual-trigger.js";
import { mergeManifest, type MergeConfig } from "../core-nodes/merge.js";
import { transformManifest, type TransformConfig } from "../core-nodes/transform.js";
import { webhookTriggerManifest, type WebhookTriggerConfig } from "../core-nodes/webhook-trigger.js";
import {
  NodeExecutionError,
  NodeRuntimeRegistry,
  type NodeExecutionContext,
  type NodeRuntimeDefinition,
} from "../runtime.js";
import { hasForbiddenPathSegment } from "../security.js";
import { evaluateConditionConfig } from "./condition-evaluator.js";
import {
  HTTP_RUNTIME_MAX_TIMEOUT_MS,
  safeHttpRequest,
  SsrfSecurityError,
  type SafeHttpClientOptions,
} from "./ssrf-guard.js";

const DELAY_UNIT_MS: Record<DelayConfig["unit"], number> = {
  ms: 1,
  seconds: 1_000,
  minutes: 60_000,
  hours: 3_600_000,
};

function buildExpressionContext(ctx: NodeExecutionContext): ExpressionContext {
  const nodes: Record<string, { output: unknown }> = {};
  const sources = ctx.ancestorOutputs ?? ctx.upstreamOutputs;
  for (const [nodeId, output] of Object.entries(sources)) {
    nodes[nodeId] = { output };
  }
  // Ensure `{{trigger.body.*}}` resolves consistently whether the raw trigger payload
  // was passed directly or pre-wrapped with `{ body }`.
  const triggerObj =
    ctx.trigger && typeof ctx.trigger === "object" && !Array.isArray(ctx.trigger)
      ? (ctx.trigger as Record<string, unknown>)
      : undefined;
  const normalizedTrigger =
    triggerObj && "body" in triggerObj ? triggerObj : { body: ctx.trigger };

  return {
    trigger: normalizedTrigger,
    nodes,
    execution: {
      id: ctx.executionId,
      startedAt: ctx.metadata.triggeredAt,
      mode: "live",
    },
  };
}

function setSafeNestedProperty(
  target: Record<string, unknown>,
  dotPath: string,
  value: unknown,
): void {
  if (hasForbiddenPathSegment(dotPath)) {
    throw new NodeExecutionError(
      "FORBIDDEN_CONFIG_KEY",
      `Forbidden prototype key in targetKey "${dotPath}".`,
      { retryable: false, category: "security" },
    );
  }
  const parts = dotPath.split(".").map((p) => p.trim()).filter(Boolean);
  let cursor = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!Object.prototype.hasOwnProperty.call(cursor, key) || typeof cursor[key] !== "object" || cursor[key] === null) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (leaf) {
    cursor[leaf] = value;
  }
}

export interface CoreRuntimeOptions {
  httpClientOptions?: SafeHttpClientOptions;
}

const manualTriggerRuntime: NodeRuntimeDefinition<ManualTriggerConfig> = {
  manifest: manualTriggerManifest,
  isIdempotent: () => true,
  async execute(config, ctx) {
    const body =
      ctx.trigger && typeof ctx.trigger === "object" && !Array.isArray(ctx.trigger)
        ? ctx.trigger
        : config.samplePayload;
    return {
      status: "succeeded",
      output: {
        triggeredAt: ctx.metadata.triggeredAt,
        source: "manual",
        body,
      },
      activeOutputHandles: ["output"],
    };
  },
  async simulate() {
    throw new Error("Simulation is not implemented in Phase 4.");
  },
};

const webhookTriggerRuntime: NodeRuntimeDefinition<WebhookTriggerConfig> = {
  manifest: webhookTriggerManifest,
  isIdempotent: () => true,
  async execute(_config, ctx) {
    const triggerObj =
      ctx.trigger && typeof ctx.trigger === "object" && !Array.isArray(ctx.trigger)
        ? (ctx.trigger as Record<string, unknown>)
        : { body: ctx.trigger };
    return {
      status: "succeeded",
      output: {
        receivedAt: ctx.metadata.triggeredAt,
        method: triggerObj.method ?? "POST",
        path: triggerObj.path ?? "",
        headers: triggerObj.headers ?? {},
        query: triggerObj.query ?? {},
        body: "body" in triggerObj ? triggerObj.body : triggerObj,
      },
      activeOutputHandles: ["output"],
    };
  },
  async simulate() {
    throw new Error("Simulation is not implemented in Phase 4.");
  },
};

function createHttpRequestRuntime(options?: CoreRuntimeOptions): NodeRuntimeDefinition<HttpRequestConfig> {
  return {
    manifest: httpRequestManifest,
    isIdempotent: (config) =>
      config.method === "GET" || config.method === "HEAD" || config.allowUnsafeRetry === true,
    async execute(config, ctx) {
      const exprCtx = buildExpressionContext(ctx);
      let resolvedUrl: string;
      let resolvedHeaders: Record<string, string>;
      let resolvedQuery: Record<string, string>;
      let resolvedBody: unknown;

      try {
        resolvedUrl = String(resolveExpressionValue(config.url, exprCtx, { strict: true }));
        resolvedHeaders = resolveExpressionValue(config.headers, exprCtx, {
          strict: true,
        }) as Record<string, string>;
        resolvedQuery = resolveExpressionValue(config.queryParams, exprCtx, {
          strict: true,
        }) as Record<string, string>;
        resolvedBody =
          config.body !== undefined
            ? resolveExpressionValue(config.body, exprCtx, { strict: true })
            : undefined;
      } catch (err) {
        throw new NodeExecutionError(
          "EXPRESSION_ERROR",
          err instanceof Error ? err.message : "Failed to resolve HTTP request template.",
          { retryable: false, category: "validation" },
        );
      }

      if (!resolvedUrl) {
        throw new NodeExecutionError("INVALID_URL", "HTTP Request URL must not be empty.", {
          retryable: false,
          category: "config",
        });
      }

      const clampedTimeout = Math.min(config.timeoutMs, HTTP_RUNTIME_MAX_TIMEOUT_MS);

      try {
        const res = await safeHttpRequest(
          {
            method: config.method,
            url: resolvedUrl,
            headers: resolvedHeaders,
            queryParams: resolvedQuery,
            bodyType: config.bodyType,
            body: resolvedBody,
            timeoutMs: clampedTimeout,
            followRedirects: config.followRedirects,
            maxRedirects: config.maxRedirects,
            maxResponseBytes: ctx.limits.maxResponseBytes,
            signal: ctx.signal,
          },
          options?.httpClientOptions,
        );

        if (config.failOnHttpError && res.status >= 400) {
          const retryableStatus =
            res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
          throw new NodeExecutionError(
            `HTTP_${res.status}`,
            `HTTP request failed with status ${res.status}${res.statusText ? ` ${res.statusText}` : ""}.`,
            {
              retryable: retryableStatus,
              category: "network",
              details: { status: res.status, url: res.url },
            },
          );
        }

        return {
          status: "succeeded",
          output: res,
          activeOutputHandles: ["output"],
        };
      } catch (err) {
        if (err instanceof NodeExecutionError) throw err;
        if (err instanceof SsrfSecurityError) {
          const category =
            err.code === "HTTP_TIMEOUT"
              ? "timeout"
              : err.code === "HTTP_CANCELLED"
                ? "cancelled"
                : err.code === "SSRF_BLOCKED" || err.code === "HTTP_PROTOCOL_NOT_ALLOWED"
                  ? "security"
                  : "network";
          throw new NodeExecutionError(err.code, err.message, {
            retryable: err.retryable,
            category,
          });
        }
        throw new NodeExecutionError(
          "HTTP_INTERNAL_ERROR",
          err instanceof Error ? err.message : "Unexpected HTTP request error.",
          { retryable: false, category: "internal" },
        );
      }
    },
    async simulate() {
      throw new Error("Simulation is not implemented in Phase 4.");
    },
  };
}

const conditionRuntime: NodeRuntimeDefinition<ConditionConfig> = {
  manifest: conditionManifest,
  isIdempotent: () => true,
  async execute(config, ctx) {
    const exprCtx = buildExpressionContext(ctx);
    const evaluated = evaluateConditionConfig(config, exprCtx);
    return {
      status: "succeeded",
      output: evaluated,
      activeOutputHandles: [evaluated.matchedBranch],
    };
  },
  async simulate() {
    throw new Error("Simulation is not implemented in Phase 4.");
  },
};

const transformRuntime: NodeRuntimeDefinition<TransformConfig> = {
  manifest: transformManifest,
  isIdempotent: () => true,
  async execute(config, ctx) {
    const exprCtx = buildExpressionContext(ctx);
    const base: Record<string, unknown> = {};

    if (config.mode === "merge") {
      for (const value of Object.values(ctx.upstreamOutputs)) {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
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
          resolved = resolveExpressionValue(mapping.value, exprCtx, { strict: true });
        } catch (err) {
          throw new NodeExecutionError(
            "EXPRESSION_ERROR",
            err instanceof Error ? err.message : `Failed to resolve mapping "${mapping.targetKey}".`,
            { retryable: false, category: "validation" },
          );
        }
      } else {
        resolved = mapping.value;
      }
      setSafeNestedProperty(base, mapping.targetKey, resolved);
    }

    return {
      status: "succeeded",
      output: base,
      activeOutputHandles: ["output"],
    };
  },
  async simulate() {
    throw new Error("Simulation is not implemented in Phase 4.");
  },
};

const delayRuntime: NodeRuntimeDefinition<DelayConfig> = {
  manifest: delayManifest,
  isIdempotent: () => true,
  async execute(config, ctx) {
    const totalMs = Math.round(config.duration * DELAY_UNIT_MS[config.unit]);
    if (totalMs < 100 || totalMs > ctx.limits.maxDelayMs) {
      throw new NodeExecutionError(
        "DELAY_OUT_OF_RANGE",
        `Delay duration ${totalMs}ms is outside allowed bounds.`,
        { retryable: false, category: "config" },
      );
    }
    const scheduledResumeAt = new Date(Date.now() + totalMs).toISOString();
    return {
      status: "waiting",
      resumeAfterMs: totalMs,
      output: {
        delayedMs: totalMs,
        scheduledResumeAt,
      },
    };
  },
  async simulate() {
    throw new Error("Simulation is not implemented in Phase 4.");
  },
};

const mergeRuntime: NodeRuntimeDefinition<MergeConfig> = {
  manifest: mergeManifest,
  isIdempotent: () => true,
  async execute(config, ctx) {
    const entries = Object.entries(ctx.upstreamOutputs);
    if (config.outputMode === "array") {
      return {
        status: "succeeded",
        output: {
          joinPolicy: config.joinPolicy,
          items: entries.map(([, val]) => val),
        },
        activeOutputHandles: ["output"],
      };
    }
    if (config.outputMode === "shallow_merge") {
      const merged: Record<string, unknown> = {};
      for (const [, val] of entries) {
        if (val && typeof val === "object" && !Array.isArray(val)) {
          for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
            if (!hasForbiddenPathSegment(k)) {
              merged[k] = v;
            }
          }
        }
      }
      return {
        status: "succeeded",
        output: merged,
        activeOutputHandles: ["output"],
      };
    }

    const keyed: Record<string, unknown> = {};
    for (const [nodeId, val] of entries) {
      keyed[nodeId] = val;
    }
    return {
      status: "succeeded",
      output: keyed,
      activeOutputHandles: ["output"],
    };
  },
  async simulate() {
    throw new Error("Simulation is not implemented in Phase 4.");
  },
};

export function createCoreRuntimeRegistry(options?: CoreRuntimeOptions): NodeRuntimeRegistry {
  const registry = new NodeRuntimeRegistry();
  registry.register(manualTriggerRuntime);
  registry.register(webhookTriggerRuntime);
  registry.register(createHttpRequestRuntime(options));
  registry.register(conditionRuntime);
  registry.register(transformRuntime);
  registry.register(delayRuntime);
  registry.register(mergeRuntime);
  return registry;
}
