import "dotenv/config";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { baseNodeEnvSchema, parseEnv, redisEnvSchema } from "@flowforge/shared";

// Support running from either apps/worker or monorepo root.
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

export const workerEnvSchema = baseNodeEnvSchema.merge(redisEnvSchema).extend({
  DATABASE_URL: z
    .string()
    .url()
    .refine(
      (url) => url.startsWith("postgres://") || url.startsWith("postgresql://"),
      "DATABASE_URL must use postgres:// or postgresql:// scheme",
    )
    .optional(),
  WORKER_ID: z.string().min(1).default("worker-local-1"),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  WORKER_MAX_NODE_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(4),
  WORKER_QUEUE_PREFIX: z.string().min(1).default("flowforge"),
  SCHEDULER_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(300_000).default(10_000),
  SCHEDULER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).max(60_000).default(5_000),
  WORKER_HEARTBEAT_TTL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function getWorkerEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source, "Worker environment");
}
