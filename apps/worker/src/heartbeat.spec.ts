import { describe, expect, it, vi } from "vitest";
import { WorkerHeartbeatReporter } from "./heartbeat.js";

describe("WorkerHeartbeatReporter", () => {
  it("writes HEALTHY heartbeat with TTL before registering in set, includes instanceId, and transitions cleanly to SHUTTING_DOWN", async () => {
    const store = new Map<string, { value: string; ttl: number }>();
    const setMembers = new Set<string>();
    const callOrder: string[] = [];
    const client = {
      set: vi.fn(async (key: string, value: string, _mode: "EX", ttl: number) => {
        callOrder.push("set");
        store.set(key, { value, ttl });
      }),
      sadd: vi.fn(async (_key: string, member: string) => {
        callOrder.push("sadd");
        setMembers.add(member);
      }),
    };

    let activeJobs = 2;
    const reporter = new WorkerHeartbeatReporter({
      client,
      workerId: "worker-unit-1",
      concurrency: 5,
      queues: ["workflow-execution"],
      ttlSeconds: 30,
      getActiveJobs: () => activeJobs,
    });

    const first = await reporter.report();
    expect(first.status).toBe("HEALTHY");
    expect(first.activeJobs).toBe(2);
    expect(first.instanceId).toBeTruthy();
    expect(callOrder).toEqual(["set", "sadd"]);
    expect(setMembers.has("worker-unit-1")).toBe(true);
    expect(store.get("flowforge:worker:worker-unit-1")?.ttl).toBe(30);

    activeJobs = 0;
    const shutdown = await reporter.markShuttingDown();
    expect(shutdown.status).toBe("SHUTTING_DOWN");
    expect(shutdown.activeJobs).toBe(0);
    const persisted = JSON.parse(store.get("flowforge:worker:worker-unit-1")!.value) as {
      status: string;
    };
    expect(persisted.status).toBe("SHUTTING_DOWN");
  });
});
