import { describe, expect, it } from "vitest";
import {
  assertExecutionTransition,
  assertNodeTransition,
  canTransitionExecutionStatus,
  canTransitionNodeStatus,
  capPersistedOutput,
  ExpressionResolutionError,
  redactHeaders,
  redactSensitiveValue,
  resolveExpressionValue,
  resolveTemplateString,
  sanitizeLogMessage,
  type ExpressionContext,
} from "./index.js";

const sampleCtx: ExpressionContext = {
  trigger: {
    body: {
      email: "alice@example.com",
      total: 7500,
      active: true,
      items: [
        { sku: "SKU-1", price: 2500 },
        { sku: "SKU-2", price: 5000 },
      ],
      nullable: null,
    },
    headers: {
      "x-order-id": "ORD-99",
    },
  },
  nodes: {
    http_1: {
      output: {
        customerId: "cust_42",
        tags: ["vip", "priority"],
      },
    },
  },
  execution: {
    id: "exec-1",
    startedAt: "2026-12-21T00:00:00.000Z",
    mode: "live",
  },
};

describe("safe expression & template resolver", () => {
  it("resolves nested references, bracket keys, and array indexes preserving types", () => {
    expect(resolveExpressionValue("{{trigger.body.email}}", sampleCtx)).toBe("alice@example.com");
    expect(resolveExpressionValue("{{trigger.body.total}}", sampleCtx)).toBe(7500);
    expect(resolveExpressionValue("{{trigger.body.active}}", sampleCtx)).toBe(true);
    expect(resolveExpressionValue("{{trigger.body.nullable}}", sampleCtx)).toBeNull();
    expect(resolveExpressionValue('{{trigger.headers["x-order-id"]}}', sampleCtx)).toBe("ORD-99");
    expect(resolveExpressionValue("{{trigger.body.items[0].sku}}", sampleCtx)).toBe("SKU-1");
    expect(resolveExpressionValue("{{trigger.body.items.1.price}}", sampleCtx)).toBe(5000);
    expect(resolveExpressionValue("{{nodes.http_1.output.customerId}}", sampleCtx)).toBe("cust_42");
  });

  it("interpolates multiple expressions inside a single string", () => {
    expect(
      resolveTemplateString(
        "Order {{trigger.headers['x-order-id']}} for {{trigger.body.email}} ({{nodes.http_1.output.customerId}})",
        sampleCtx,
      ),
    ).toBe("Order ORD-99 for alice@example.com (cust_42)");
  });

  it("throws useful errors for missing references in strict mode and undefined in non-strict", () => {
    expect(() => resolveExpressionValue("{{trigger.body.missing}}", sampleCtx)).toThrowError(
      ExpressionResolutionError,
    );
    expect(() => resolveExpressionValue("{{trigger.body.items[9].sku}}", sampleCtx)).toThrow(
      /out of bounds/,
    );
    expect(() => resolveExpressionValue("{{trigger.body.nullable.foo}}", sampleCtx)).toThrow(
      /null/,
    );
    expect(
      resolveExpressionValue("{{trigger.body.missing}}", sampleCtx, { strict: false }),
    ).toBeUndefined();
  });

  it("rejects malformed syntax, unbalanced braces, and method invocation attempts", () => {
    const malformed = [
      "{{}}",
      "{{trigger.body.email",
      "trigger.body.email}}",
      "{{trigger.{{nested}}}}",
      "{{trigger.body.email.toUpperCase()}}",
      "{{trigger.body.total + 1}}",
      "{{trigger.body.email; process.exit(1)}}",
      "{{trigger.body.items[-1]}}",
      "{{trigger.body..email}}",
    ];
    for (const expr of malformed) {
      expect(() => resolveExpressionValue(expr, sampleCtx)).toThrowError(ExpressionResolutionError);
    }
  });

  it("blocks prototype pollution keys and sensitive/runtime roots", () => {
    const malicious = [
      "{{trigger.__proto__.polluted}}",
      "{{trigger.body.constructor.prototype}}",
      '{{trigger["__proto__"]}}',
      "{{process.env.DATABASE_URL}}",
      "{{env.JWT_ACCESS_SECRET}}",
      "{{globalThis.fetch}}",
      "{{credentials.auth}}",
      "{{secrets.apiKey}}",
      "{{fs.readFileSync}}",
      "{{require}}",
    ];
    for (const expr of malicious) {
      expect(() => resolveExpressionValue(expr, sampleCtx)).toThrowError(ExpressionResolutionError);
    }
  });

  it("rejects accessing function properties even on valid objects", () => {
    const ctxWithFn: ExpressionContext = {
      trigger: { run: () => "evil" },
      nodes: {},
    };
    expect(() => resolveExpressionValue("{{trigger.run}}", ctxWithFn)).toThrowError(
      ExpressionResolutionError,
    );
  });
});

describe("execution & node state machines", () => {
  it("enforces valid transitions and rejects terminal reversals", () => {
    expect(canTransitionExecutionStatus("QUEUED", "RUNNING")).toBe(true);
    expect(canTransitionExecutionStatus("RUNNING", "WAITING")).toBe(true);
    expect(canTransitionExecutionStatus("WAITING", "RUNNING")).toBe(true);
    expect(canTransitionExecutionStatus("RUNNING", "COMPLETED")).toBe(true);
    expect(canTransitionExecutionStatus("COMPLETED", "RUNNING")).toBe(false);
    expect(canTransitionExecutionStatus("FAILED", "QUEUED")).toBe(false);
    expect(canTransitionExecutionStatus("CANCELLED", "RUNNING")).toBe(false);
    expect(() => assertExecutionTransition("COMPLETED", "RUNNING")).toThrow();

    expect(canTransitionNodeStatus("PENDING", "SKIPPED")).toBe(true);
    expect(canTransitionNodeStatus("RUNNING", "WAITING")).toBe(true);
    expect(canTransitionNodeStatus("WAITING", "COMPLETED")).toBe(true);
    expect(canTransitionNodeStatus("SKIPPED", "RUNNING")).toBe(false);
    expect(() => assertNodeTransition("COMPLETED", "FAILED")).toThrow();
  });
});

describe("redaction & 64 KB output capping", () => {
  it("redacts sensitive headers, nested keys, inline bearer tokens, and literal secrets", () => {
    expect(
      redactHeaders({ Authorization: "Bearer super-secret", "Content-Type": "application/json" }),
    ).toEqual({
      Authorization: "[REDACTED]",
      "Content-Type": "application/json",
    });

    const redacted = redactSensitiveValue({
      email: "a@b.com",
      nested: { password: "pw", apiKey: "k-123", cookie: "sid=xyz" },
    }) as Record<string, unknown>;
    expect(redacted.email).toBe("a@b.com");
    expect((redacted.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).apiKey).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).cookie).toBe("[REDACTED]");

    expect(sanitizeLogMessage("Auth failed: Bearer abc.def.ghi", 200)).toBe(
      "Auth failed: Bearer [REDACTED]",
    );
    expect(sanitizeLogMessage("Leaked mySecretValue123 here", 200, ["mySecretValue123"])).toBe(
      "Leaked [REDACTED] here",
    );
  });

  it("caps outputs larger than 64 KB deterministically", () => {
    const huge = { blob: "x".repeat(80 * 1024) };
    const capped = capPersistedOutput(huge);
    expect(capped.truncated).toBe(true);
    expect(capped.byteLength).toBeGreaterThan(64 * 1024);
    expect((capped.value as { _truncated: boolean })._truncated).toBe(true);
  });
});
