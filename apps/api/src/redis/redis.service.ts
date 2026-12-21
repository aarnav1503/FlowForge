import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { API_ENV_TOKEN, ApiEnv } from "../env";

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;

  constructor(@Inject(API_ENV_TOKEN) env: ApiEnv) {
    const commonOptions = {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      connectTimeout: 3000,
    };

    this.client = env.REDIS_URL
      ? new Redis(env.REDIS_URL, commonOptions)
      : new Redis({
          ...commonOptions,
          host: env.REDIS_HOST,
          port: env.REDIS_PORT,
          password: env.REDIS_PASSWORD || undefined,
        });

    // Avoid crashing the process on unhandled socket errors during readiness probing.
    this.client.on("error", (err) => {
      this.logger.warn(`Redis client error: ${err.message}`);
    });
  }

  getClient(): Redis {
    return this.client;
  }

  async setCancelFlag(key: string, ttlSeconds = 3600): Promise<void> {
    if (this.client.status === "wait") {
      await this.client.connect();
    }
    await this.client.set(key, "1", "EX", ttlSeconds);
  }

  /**
   * Fixed-window Redis rate limiter. Returns `{ allowed, count, retryAfterSeconds }`.
   */
  async consumeRateLimit(
    key: string,
    limit: number,
    windowSeconds = 60,
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }> {
    if (this.client.status === "wait") {
      await this.client.connect();
    }
    const count = await this.client.incr(key);
    if (count === 1) {
      await this.client.expire(key, windowSeconds);
    }
    const ttl = await this.client.ttl(key);
    return {
      allowed: count <= limit,
      count,
      retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
    };
  }

  /**
   * Atomic replay guard: returns true if key was newly set, false if already seen.
   */
  async claimReplayKey(key: string, ttlSeconds: number): Promise<boolean> {
    if (this.client.status === "wait") {
      await this.client.connect();
    }
    const result = await this.client.set(key, "1", "EX", ttlSeconds, "NX");
    return result === "OK";
  }

  async checkHealth(): Promise<{ status: "up" | "down"; error?: string }> {
    try {
      if (this.client.status === "wait") {
        await this.client.connect();
      }
      const pong = await this.client.ping();
      return pong === "PONG" ? { status: "up" } : { status: "down", error: "Unexpected ping" };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Redis connection failed";
      this.logger.warn(`Redis readiness check failed: ${message}`);
      return { status: "down", error: "Redis unreachable" };
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== "end") {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
    }
  }
}
