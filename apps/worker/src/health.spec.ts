import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createWorkerHealthServer } from "./health.js";

describe("worker health server", () => {
  const checkRedis = vi.fn<() => Promise<boolean>>();
  const server = createWorkerHealthServer({
    workerId: "test-worker-1",
    queueName: "workflow-execution",
    checkRedis,
  });
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("GET /health/live returns 200 ok", async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    const body = (await res.json()) as { status: string; workerId: string };
    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.workerId).toBe("test-worker-1");
  });

  it("GET /health/ready returns 200 when redis is reachable", async () => {
    checkRedis.mockResolvedValueOnce(true);
    const res = await fetch(`${baseUrl}/health/ready`);
    expect(res.status).toBe(200);
  });

  it("GET /health/ready returns 503 when redis is unreachable", async () => {
    checkRedis.mockResolvedValueOnce(false);
    const res = await fetch(`${baseUrl}/health/ready`);
    expect(res.status).toBe(503);
  });
});
