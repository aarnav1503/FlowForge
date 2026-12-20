import "dotenv/config";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { baseNodeEnvSchema, parseEnv, redisEnvSchema } from "@flowforge/shared";

// Support running from either apps/worker or monorepo root.
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

export const workerEnvSchema = baseNodeEnvSchema.merge(redisEnvSchema).extend({
  WORKER_ID: z.string().min(1).default("worker-local-1"),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  WORKER_QUEUE_PREFIX: z.string().min(1).default("flowforge"),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function getWorkerEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source, "Worker environment");
}
