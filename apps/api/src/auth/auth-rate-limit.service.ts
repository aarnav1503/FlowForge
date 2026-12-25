import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { Request, Response } from "express";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { RedisService } from "../redis/redis.service";

interface Bucket {
  scope: string;
  subject: string;
  limit: number;
}

const MAX_MEMORY_KEYS = 10_000;

/**
 * Fixed-window limits for the unauthenticated auth endpoints. Every counter expires
 * with its window, so nothing can lock an account or address permanently.
 *
 * Buckets are consumed in order and checking stops at the first one that is full, so
 * requests already blocked for one address never count against the account.
 */
@Injectable()
export class AuthRateLimitService {
  private readonly logger = new Logger(AuthRateLimitService.name);
  /** Per-process counters used only while Redis is unreachable. */
  private readonly memory = new Map<string, { count: number; expiresAt: number }>();

  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {}

  async checkLogin(req: Request, res: Response, email: string): Promise<void> {
    const ip = this.clientIp(req);
    await this.consume(res, [
      { scope: "login:ip", subject: ip, limit: this.env.AUTH_RATE_LIMIT_LOGIN_IP_MAX },
      { scope: "login:ip-email", subject: `${ip}|${email}`, limit: this.env.AUTH_RATE_LIMIT_LOGIN_MAX },
      { scope: "login:email", subject: email, limit: this.env.AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX },
    ]);
  }

  async checkRegister(req: Request, res: Response, email: string): Promise<void> {
    const ip = this.clientIp(req);
    await this.consume(res, [
      { scope: "register:ip", subject: ip, limit: this.env.AUTH_RATE_LIMIT_REGISTER_IP_MAX },
      { scope: "register:ip-email", subject: `${ip}|${email}`, limit: this.env.AUTH_RATE_LIMIT_REGISTER_MAX },
    ]);
  }

  async checkRefresh(req: Request, res: Response): Promise<void> {
    await this.consume(res, [
      { scope: "refresh:ip", subject: this.clientIp(req), limit: this.env.AUTH_RATE_LIMIT_REFRESH_IP_MAX },
    ]);
  }

  /**
   * X-Real-IP is set by Railway's edge. It is read only when configuration says the
   * API sits behind that edge; otherwise any caller could choose its own address.
   */
  clientIp(req: Request): string {
    if (this.env.AUTH_TRUST_X_REAL_IP) {
      const header = req.headers["x-real-ip"];
      if (typeof header === "string" && isIP(header.trim())) return header.trim();
    }
    return req.ip ?? req.socket.remoteAddress ?? "unknown";
  }

  private async consume(res: Response, buckets: Bucket[]): Promise<void> {
    const windowSeconds = this.env.AUTH_RATE_LIMIT_WINDOW_SECONDS;
    for (const bucket of buckets) {
      // Hashed so that Redis never holds email addresses or client IPs in key names.
      const digest = createHash("sha256").update(bucket.subject).digest("hex");
      const key = `${this.env.WORKER_QUEUE_PREFIX}:ratelimit:auth:${bucket.scope}:${digest}`;

      let result: { count: number; retryAfterSeconds: number };
      try {
        result = await this.redis.consumeRateLimit(key, bucket.limit, windowSeconds);
      } catch {
        this.logger.warn("Redis unavailable; applying per-process authentication rate limits.");
        result = this.consumeInMemory(key, windowSeconds);
      }

      if (result.count > bucket.limit) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        throw new AppHttpException(
          HttpStatus.TOO_MANY_REQUESTS,
          "RATE_LIMITED",
          "Too many attempts. Please try again later.",
        );
      }
    }
  }

  private consumeInMemory(key: string, windowSeconds: number) {
    const now = Date.now();
    let entry = this.memory.get(key);
    if (!entry || entry.expiresAt <= now) {
      if (this.memory.size >= MAX_MEMORY_KEYS) {
        const oldest = this.memory.keys().next().value;
        if (oldest !== undefined) this.memory.delete(oldest);
      }
      entry = { count: 0, expiresAt: now + windowSeconds * 1000 };
      this.memory.set(key, entry);
    }
    entry.count += 1;
    return { count: entry.count, retryAfterSeconds: Math.ceil((entry.expiresAt - now) / 1000) };
  }
}
