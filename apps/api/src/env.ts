import "dotenv/config";
import { randomBytes } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { baseNodeEnvSchema, parseEnv, redisEnvSchema } from "@flowforge/shared";

// Support running from either apps/api or monorepo root.
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

export const apiEnvSchema = baseNodeEnvSchema
  .merge(redisEnvSchema)
  .extend({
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
    WORKER_QUEUE_PREFIX: z.string().min(1).default("flowforge"),
    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters").optional(),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    AUTH_COOKIE_SECURE: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === "true")),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && !env.JWT_ACCESS_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["JWT_ACCESS_SECRET"],
        message: "JWT_ACCESS_SECRET is required in production.",
      });
    }
  });

export type ApiEnv = Omit<
  z.infer<typeof apiEnvSchema>,
  "JWT_ACCESS_SECRET" | "AUTH_COOKIE_SECURE"
> & {
  JWT_ACCESS_SECRET: string;
  AUTH_COOKIE_SECURE: boolean;
  JWT_SECRET_IS_EPHEMERAL: boolean;
};

let cachedEnv: ApiEnv | undefined;

export function getApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const resolve = (raw: Record<string, string | undefined>): ApiEnv => {
    const parsed = parseEnv(apiEnvSchema, raw, "API environment");
    const isEphemeral = !parsed.JWT_ACCESS_SECRET;
    return {
      ...parsed,
      // Never use a weak hardcoded secret: generate a CSPRNG ephemeral key in dev/test only.
      JWT_ACCESS_SECRET: parsed.JWT_ACCESS_SECRET ?? randomBytes(48).toString("base64url"),
      JWT_SECRET_IS_EPHEMERAL: isEphemeral,
      AUTH_COOKIE_SECURE: parsed.AUTH_COOKIE_SECURE ?? parsed.NODE_ENV === "production",
    };
  };

  if (source === process.env) {
    if (!cachedEnv) {
      cachedEnv = resolve(source);
    }
    return cachedEnv;
  }
  return resolve(source);
}

export const API_ENV_TOKEN = Symbol("API_ENV_TOKEN");
