import { describe, expect, it, vi } from "vitest";
import {
  createCoreRuntimeRegistry,
  isBlockedHostname,
  isBlockedIpAddress,
  NodeExecutionError,
  safeHttpRequest,
  SsrfSecurityError,
  type NodeExecutionContext,
} from "./runtime.js";

function makeCtx(overrides: Partial<NodeExecutionContext> = {}): NodeExecutionContext {
  return {
    executionId: "exec-test",
    workflowId: "wf-test",
    workflowVersionId: "ver-test",
    workspaceId: "ws-test",
    nodeId: "node_1",
    attempt: 1,
    isSimulation: false,
    trigger: { body: { email: "alice@example.com", total: 6500, role: "admin" } },
    upstreamOutputs: {},
    credentials: { get: async () => null },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    limits: {
      maxResponseBytes: 5 * 1024 * 1024,
      maxOutputBytes: 64 * 1024,
      maxRedirects: 5,
      maxDelayMs: 24 * 60 * 60 * 1000,
      allowPrivateNetwork: false,
    },
    metadata: {
      correlationId: "corr-1",
      triggerType: "MANUAL",
      triggeredAt: "2026-12-21T00:00:00.000Z",
      retry: {
        attempt: 1,
        maxAttempts: 1,
        backoffMs: 1000,
        backoffStrategy: "fixed",
        isRetryable: false,
      },
      timeout: {
        timeoutMs: 30_000,
        startedAt: "2026-12-21T00:00:00.000Z",
        deadlineAt: "2026-12-21T00:00:30.000Z",
      },
    },
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("SSRF guard & safeHttpRequest", () => {
  it("blocks loopback, private, link-local, metadata, multicast, reserved, and mapped IPv6 addresses", () => {
    const blocked = [
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "172.16.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "240.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:169.254.169.254",
      "not-an-ip",
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }

    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);
    expect(isBlockedIpAddress("1.1.1.1")).toBe(false);
    expect(isBlockedHostname("localhost")).toBe(true);
    expect(isBlockedHostname("metadata.google.internal")).toBe(true);
    expect(isBlockedHostname("api.example.com")).toBe(false);
  });

  it("rejects non-HTTP protocols, embedded credentials, and DNS rebinding / mixed DNS answers", async () => {
    await expect(
      safeHttpRequest({ method: "GET", url: "file:///etc/passwd" }),
    ).rejects.toThrowError(SsrfSecurityError);

    await expect(
      safeHttpRequest({ method: "GET", url: "https://user:pass@example.com/api" }),
    ).rejects.toThrowError(SsrfSecurityError);

    // Mixed public + private DNS response must be rejected (DNS rebinding defense).
    await expect(
      safeHttpRequest(
        { method: "GET", url: "https://rebind.example.com/data" },
        {
          dnsLookup: async () => [
            { address: "93.184.216.34", family: 4 },
            { address: "127.0.0.1", family: 4 },
          ],
        },
      ),
    ).rejects.toThrow(/prohibited IP/);
  });

  it("revalidates redirects, blocks redirect to private IP, and strips auth headers cross-origin", async () => {
    const seenHeaders: Array<Record<string, string>> = [];

    await expect(
      safeHttpRequest(
        {
          method: "GET",
          url: "https://public.example.com/start",
          headers: { Authorization: "Bearer top-secret" },
        },
        {
          dnsLookup: async (host) =>
            host === "public.example.com"
              ? [{ address: "93.184.216.34", family: 4 }]
              : [{ address: "169.254.169.254", family: 4 }],
          transport: async (args) => {
            seenHeaders.push({ ...args.headers });
            return {
              status: 302,
              statusText: "Found",
              headers: { Location: "http://internal.example.com/latest/meta-data/" },
              body: Buffer.alloc(0),
            };
          },
        },
      ),
    ).rejects.toThrow(/prohibited IP/);

    // Verify cross-origin redirect strips Authorization before next hop.
    const hopHeaders: Array<Record<string, string>> = [];
    const res = await safeHttpRequest(
      {
        method: "GET",
        url: "https://origin-a.example.com/start",
        headers: { Authorization: "Bearer secret", "X-Custom": "keep" },
      },
      {
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        transport: async (args) => {
          hopHeaders.push({ ...args.headers });
          if (args.parsedUrl.hostname === "origin-a.example.com") {
            return {
              status: 302,
              statusText: "Found",
              headers: { Location: "https://origin-b.example.com/final" } as Record<string, string>,
              body: Buffer.alloc(0),
            };
          }
          return {
            status: 200,
            statusText: "OK",
            headers: {
              "content-type": "application/json",
              "set-cookie": "session=secret",
            } as Record<string, string>,
            body: Buffer.from(JSON.stringify({ ok: true })),
          };
        },
      },
    );
    expect(hopHeaders[0]?.Authorization).toBe("Bearer secret");
    expect(hopHeaders[1]?.Authorization).toBeUndefined();
    expect(hopHeaders[1]?.["X-Custom"]).toBe("keep");
    expect(res.headers["set-cookie"]).toBe("[REDACTED]");
    expect(res.body).toEqual({ ok: true });
  });

  it("clamps HTTP timeout to 30s and surfaces oversized response error", async () => {
    let observedTimeout = 0;
    await safeHttpRequest(
      { method: "GET", url: "https://public.example.com/ok", timeoutMs: 120_000 },
      {
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        transport: async (args) => {
          observedTimeout = args.timeoutMs;
          return { status: 200, statusText: "OK", headers: {}, body: Buffer.from("ok") };
        },
      },
    );
    expect(observedTimeout).toBeLessThanOrEqual(30_000);

    await expect(
      safeHttpRequest(
        { method: "GET", url: "https://public.example.com/big", maxResponseBytes: 100 },
        {
          dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
          transport: async () => {
            throw new SsrfSecurityError("RESPONSE_TOO_LARGE", "Response exceeded limit.");
          },
        },
      ),
    ).rejects.toThrow(/exceeded limit/);
  });
});

describe("seven core runtime nodes", () => {
  const registry = createCoreRuntimeRegistry({
    httpClientOptions: {
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      transport: async (args) => ({
        status: 200,
        statusText: "OK",
        headers: { "content-type": "application/json" },
        body: Buffer.from(JSON.stringify({ method: args.method, url: args.parsedUrl.toString() })),
      }),
    },
  });

  it("executes manual_trigger and webhook_trigger", async () => {
    const manual = await registry.getRuntime("manual_trigger", 1).execute(
      { samplePayload: {} },
      makeCtx({ trigger: { hello: "world" } }),
    );
    expect(manual.status).toBe("succeeded");
    if (manual.status === "succeeded") {
      expect(manual.output).toMatchObject({ source: "manual", body: { hello: "world" } });
    }

    const webhook = await registry.getRuntime("webhook_trigger", 1).execute(
      {
        expectedMethod: "POST",
        authMode: "hmac_sha256",
        signatureHeader: "x-flowforge-signature",
        idempotencyHeader: "idempotency-key",
        dedupWindowSeconds: 86400,
      },
      makeCtx({ trigger: { method: "POST", path: "/hook", body: { id: 1 } } }),
    );
    expect(webhook.status).toBe("succeeded");
    if (webhook.status === "succeeded") {
      expect(webhook.output).toMatchObject({ method: "POST", body: { id: 1 } });
    }
  });

  it("executes http_request and treats POST as non-idempotent by default", async () => {
    const httpDef = registry.getRuntime("http_request", 1);
    expect(httpDef.isIdempotent?.({ method: "GET", allowUnsafeRetry: false })).toBe(true);
    expect(httpDef.isIdempotent?.({ method: "POST", allowUnsafeRetry: false })).toBe(false);
    expect(httpDef.isIdempotent?.({ method: "POST", allowUnsafeRetry: true })).toBe(true);

    const res = await httpDef.execute(
      {
        method: "POST",
        url: "https://api.example.com/orders",
        headers: {},
        queryParams: {},
        bodyType: "json",
        body: { email: "{{trigger.body.email}}" },
        failOnHttpError: true,
        followRedirects: true,
        maxRedirects: 5,
        timeoutMs: 10_000,
        allowUnsafeRetry: false,
      },
      makeCtx(),
    );
    expect(res.status).toBe("succeeded");
    if (res.status === "succeeded") {
      expect(res.output).toMatchObject({ status: 200 });
    }
  });

  it("evaluates condition branches deterministically", async () => {
    const cond = registry.getRuntime("condition", 1);
    const trueRes = await cond.execute(
      {
        combinator: "and",
        rules: [{ left: "{{trigger.body.total}}", operator: "gt", right: 5000 }],
      },
      makeCtx(),
    );
    expect(trueRes.status).toBe("succeeded");
    if (trueRes.status === "succeeded") {
      expect(trueRes.activeOutputHandles).toEqual(["true"]);
    }

    const falseRes = await cond.execute(
      {
        combinator: "and",
        rules: [{ left: "{{trigger.body.total}}", operator: "lt", right: 100 }],
      },
      makeCtx(),
    );
    if (falseRes.status === "succeeded") {
      expect(falseRes.activeOutputHandles).toEqual(["false"]);
    }
  });

  it("executes transform safely and rejects forbidden prototype keys", async () => {
    const tx = registry.getRuntime("transform", 1);
    const res = await tx.execute(
      {
        mode: "replace",
        mappings: [
          { targetKey: "customer.email", valueType: "template", value: "{{trigger.body.email}}" },
          { targetKey: "source", valueType: "literal", value: "flowforge" },
        ],
      },
      makeCtx(),
    );
    expect(res.status).toBe("succeeded");
    if (res.status === "succeeded") {
      expect(res.output).toEqual({
        customer: { email: "alice@example.com" },
        source: "flowforge",
      });
    }

    await expect(
      tx.execute(
        {
          mode: "replace",
          mappings: [{ targetKey: "__proto__.bad", valueType: "literal", value: true }],
        },
        makeCtx(),
      ),
    ).rejects.toThrowError(NodeExecutionError);
  });

  it("returns waiting result for delay without blocking worker", async () => {
    const start = Date.now();
    const res = await registry.getRuntime("delay", 1).execute(
      { duration: 5, unit: "minutes" },
      makeCtx(),
    );
    expect(Date.now() - start).toBeLessThan(100);
    expect(res.status).toBe("waiting");
    if (res.status === "waiting") {
      expect(res.resumeAfterMs).toBe(300_000);
    }
  });

  it("merges upstream outputs with ANY_ACTIVE modes", async () => {
    const merge = registry.getRuntime("merge", 1);
    const keyed = await merge.execute(
      { joinPolicy: "ANY_ACTIVE", outputMode: "keyed" },
      makeCtx({ upstreamOutputs: { branch_a: { a: 1 }, branch_b: { b: 2 } } }),
    );
    if (keyed.status === "succeeded") {
      expect(keyed.output).toEqual({ branch_a: { a: 1 }, branch_b: { b: 2 } });
    }

    const shallow = await merge.execute(
      { joinPolicy: "ANY_ACTIVE", outputMode: "shallow_merge" },
      makeCtx({ upstreamOutputs: { branch_a: { a: 1 }, branch_b: { b: 2 } } }),
    );
    if (shallow.status === "succeeded") {
      expect(shallow.output).toEqual({ a: 1, b: 2 });
    }
  });
});
