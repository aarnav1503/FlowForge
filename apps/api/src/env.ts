import "dotenv/config";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { baseNodeEnvSchema, parseEnv, redisEnvSchema } from "@flowforge/shared";

// Support running from either apps/api or monorepo root.
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

export const apiEnvSchema = baseNodeEnvSchema.merge(redisEnvSchema).extend({
  DATABASE_URL: z
    .string()
    .url()
    .refine(
      (url) => url.startsWith("postgres://") || url.startsWith("postgresql://"),
      "DATABASE_URL must use postgres:// or postgresql:// scheme",
    ),
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  API_CORS_ORIGINS: z.string().default("http://localhost:5173"),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;

let cachedEnv: ApiEnv | undefined;

export function getApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  if (source === process.env) {
    if (!cachedEnv) {
      cachedEnv = parseEnv(apiEnvSchema, source, "API environment");
    }
    return cachedEnv;
  }
  return parseEnv(apiEnvSchema, source, "API environment");
}

export const API_ENV_TOKEN = Symbol("API_ENV_TOKEN");
