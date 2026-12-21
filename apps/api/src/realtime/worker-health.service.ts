import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  WORKER_HEARTBEATS_SET,
  workerHeartbeatKey,
  type WorkerHealthSnapshot,
  type WorkerHeartbeatPayload,
} from "@flowforge/shared";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { RedisService } from "../redis/redis.service";

const MAX_EXPIRED_PRUNE_PER_CALL = 100;

/**
 * Atomic Lua cleanup: removes `workerId` from the registry set ONLY if its
 * heartbeat TTL key is still absent, preventing races with a concurrently
 * starting/restarting worker that has just refreshed its key.
 */
const PRUNE_IF_MISSING_SCRIPT = `
if redis.call("EXISTS", KEYS[1]) == 0 then
  return redis.call("SREM", KEYS[2], ARGV[1])
end
return 0
`;

@Injectable()
export class WorkerHealthService {
  private readonly logger = new Logger(WorkerHealthService.name);

  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {}

  async listWorkers(nowMs = Date.now()): Promise<WorkerHealthSnapshot[]> {
    try {
      const client = this.redis.getClient();
      if (client.status === "wait") {
        await client.connect();
      }
      const workerIds = await client.smembers(WORKER_HEARTBEATS_SET);
      if (workerIds.length === 0) return [];

      const keys = workerIds.map((id) => workerHeartbeatKey(id));
      const values = await client.mget(...keys);

      const snapshots: WorkerHealthSnapshot[] = [];
      const expiredWorkerIds: string[] = [];
      for (let i = 0; i < workerIds.length; i += 1) {
        const raw = values[i];
        const workerId = workerIds[i]!;
        if (!raw) {
          expiredWorkerIds.push(workerId);
          snapshots.push({
            workerId,
            status: "STALE",
            startedAt: "",
            lastHeartbeatAt: "",
            concurrency: 0,
            activeJobs: 0,
            queues: [],
            ageMs: -1,
          });
          continue;
        }

        try {
          const parsed = JSON.parse(raw) as WorkerHeartbeatPayload;
          const lastMs = Date.parse(parsed.lastHeartbeatAt);
          const ageMs = Number.isFinite(lastMs) ? Math.max(0, nowMs - lastMs) : -1;
          const isStale = ageMs < 0 || ageMs > this.env.WORKER_STALE_THRESHOLD_MS;

          snapshots.push({
            ...parsed,
            status:
              parsed.status === "SHUTTING_DOWN"
                ? "SHUTTING_DOWN"
                : isStale
                  ? "STALE"
                  : "HEALTHY",
            ageMs,
          });
        } catch {
          snapshots.push({
            workerId,
            status: "STALE",
            startedAt: "",
            lastHeartbeatAt: "",
            concurrency: 0,
            activeJobs: 0,
            queues: [],
            ageMs: -1,
          });
        }
      }

      // Bounded, atomic pruning so expired worker IDs do not accumulate indefinitely.
      if (expiredWorkerIds.length > 0) {
        await this.pruneExpiredWorkers(
          client,
          expiredWorkerIds.slice(0, MAX_EXPIRED_PRUNE_PER_CALL),
        );
      }

      return snapshots.sort((a, b) => a.workerId.localeCompare(b.workerId));
    } catch (err) {
      this.logger.warn(
        `Failed to read worker heartbeats: ${err instanceof Error ? err.message : "unknown"}`,
      );
      return [];
    }
  }

  private async pruneExpiredWorkers(
    client: ReturnType<RedisService["getClient"]>,
    workerIds: string[],
  ): Promise<void> {
    try {
      const hasEval = typeof client.eval === "function";
      for (const workerId of workerIds) {
        if (hasEval) {
          await client.eval(
            PRUNE_IF_MISSING_SCRIPT,
            2,
            workerHeartbeatKey(workerId),
            WORKER_HEARTBEATS_SET,
            workerId,
          );
        } else {
          await client.srem(WORKER_HEARTBEATS_SET, workerId);
        }
      }
    } catch (err) {
      this.logger.warn(
        `Failed to prune expired worker IDs: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  }

  /** Minimal non-sensitive summary suitable for public readiness endpoint. */
  async getPublicSummary(): Promise<{ status: "up" | "degraded"; activeCount: number }> {
    const workers = await this.listWorkers();
    const activeCount = workers.filter((w) => w.status === "HEALTHY").length;
    return {
      status: activeCount > 0 ? "up" : "degraded",
      activeCount,
    };
  }
}
