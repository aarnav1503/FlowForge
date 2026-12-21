import { randomUUID } from "node:crypto";
import {
  DEFAULT_HEARTBEAT_TTL_SECONDS,
  WORKER_HEARTBEATS_SET,
  workerHeartbeatKey,
  type WorkerHeartbeatPayload,
} from "@flowforge/shared";

export interface HeartbeatRedisClient {
  set: (key: string, value: string, mode: "EX", ttlSeconds: number) => Promise<unknown>;
  sadd: (key: string, member: string) => Promise<unknown>;
}

export interface WorkerHeartbeatOptions {
  client: HeartbeatRedisClient;
  workerId: string;
  concurrency: number;
  queues: string[];
  ttlSeconds?: number;
  getActiveJobs: () => number;
  instanceId?: string;
}

/**
 * Publishes periodic worker health heartbeats to Redis with TTL expiry.
 * Writes the TTL heartbeat key BEFORE adding to the registry set so readers
 * never observe a newly-registered workerId with a missing key.
 * Marks status as `SHUTTING_DOWN` cleanly during graceful termination.
 */
export class WorkerHeartbeatReporter {
  private readonly startedAt = new Date().toISOString();
  private readonly ttlSeconds: number;
  private readonly instanceId: string;
  private status: "HEALTHY" | "SHUTTING_DOWN" = "HEALTHY";

  constructor(private readonly options: WorkerHeartbeatOptions) {
    this.ttlSeconds = options.ttlSeconds ?? DEFAULT_HEARTBEAT_TTL_SECONDS;
    this.instanceId = options.instanceId ?? randomUUID();
  }

  getInstanceId(): string {
    return this.instanceId;
  }

  async report(): Promise<WorkerHeartbeatPayload> {
    const payload: WorkerHeartbeatPayload = {
      workerId: this.options.workerId,
      instanceId: this.instanceId,
      status: this.status,
      startedAt: this.startedAt,
      lastHeartbeatAt: new Date().toISOString(),
      concurrency: this.options.concurrency,
      activeJobs: this.options.getActiveJobs(),
      queues: this.options.queues,
    };

    const key = workerHeartbeatKey(this.options.workerId);
    // Write TTL key first so concurrent cleanup never sees a registered ID before its key exists.
    await this.options.client.set(key, JSON.stringify(payload), "EX", this.ttlSeconds);
    await this.options.client.sadd(WORKER_HEARTBEATS_SET, this.options.workerId);
    return payload;
  }

  async markShuttingDown(): Promise<WorkerHeartbeatPayload> {
    this.status = "SHUTTING_DOWN";
    return this.report();
  }
}
