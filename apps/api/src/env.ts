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
    // Authentication rate limits (attempts per window).
    AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    AUTH_RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().min(1).max(100_000).default(10),
    AUTH_RATE_LIMIT_LOGIN_IP_MAX: z.coerce.number().int().min(1).max(100_000).default(50),
    AUTH_RATE_LIMIT_LOGIN_ACCOUNT_MAX: z.coerce.number().int().min(1).max(100_000).default(100),
    AUTH_RATE_LIMIT_REGISTER_MAX: z.coerce.number().int().min(1).max(100_000).default(10),
    AUTH_RATE_LIMIT_REGISTER_IP_MAX: z.coerce.number().int().min(1).max(100_000).default(20),
    AUTH_RATE_LIMIT_REFRESH_IP_MAX: z.coerce.number().int().min(1).max(100_000).default(30),
    // Unset: trusted only when running on Railway, whose edge sets X-Real-IP.
    AUTH_TRUST_X_REAL_IP: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === "true")),
    CREDENTIAL_ENCRYPTION_KEY: z.string().min(32).optional(),
    CREDENTIAL_ENCRYPTION_KEY_PREVIOUS: z.string().optional(),
    WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    WEBHOOK_MAX_PAYLOAD_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(10 * 1024 * 1024)
      .default(1024 * 1024),
    WEBHOOK_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(120),
    WORKER_STALE_THRESHOLD_MS: z.coerce.number().int().min(2000).max(300_000).default(15_000),
    // Phase 8 — AI Workflow Generation (server-side only; API starts safely when disabled/unconfigured)
    AI_GENERATION_ENABLED: z
      .enum(["true", "false"])
      .optional()
      .default("false")
      .transform((value) => value === "true"),
    AI_PROVIDER: z.enum(["none", "openai_compatible", "anthropic"]).default("none"),
    AI_API_KEY: z.string().min(1).optional(),
    AI_MODEL: z.string().min(1).max(160).optional(),
    AI_BASE_URL: z
      .string()
      .url()
      .refine(
        (url) => url.startsWith("http://") || url.startsWith("https://"),
        "AI_BASE_URL must use http:// or https:// scheme",
      )
      .optional(),
    AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(16_384).default(4_096),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    AI_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(120).default(10),
  })
  .superRefine((env, ctx) => {
    const isWeakOrPlaceholder = (value: string): boolean => {
      const lower = value.toLowerCase();
      if (
        lower.includes("replace_with_") ||
        lower.includes("changeme") ||
        lower.includes("example") ||
        lower.includes("placeholder")
      ) {
        return true;
      }
      // Reject trivial repeated-character secrets.
      return new Set(value).size < 6;
    };

    if (env.NODE_ENV === "production") {
      if (!env.JWT_ACCESS_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_ACCESS_SECRET"],
          message: "JWT_ACCESS_SECRET is required in production.",
        });
      } else if (isWeakOrPlaceholder(env.JWT_ACCESS_SECRET)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["JWT_ACCESS_SECRET"],
          message: "JWT_ACCESS_SECRET must not be a placeholder or weak value in production.",
        });
      }

      if (!env.CREDENTIAL_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CREDENTIAL_ENCRYPTION_KEY"],
          message: "CREDENTIAL_ENCRYPTION_KEY is required in production.",
        });
      } else if (isWeakOrPlaceholder(env.CREDENTIAL_ENCRYPTION_KEY)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CREDENTIAL_ENCRYPTION_KEY"],
          message: "CREDENTIAL_ENCRYPTION_KEY must not be a placeholder or weak value in production.",
        });
      }

      if (env.AUTH_COOKIE_SECURE === false) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AUTH_COOKIE_SECURE"],
          message: "AUTH_COOKIE_SECURE cannot be false in production.",
        });
      }

      const corsOrigins = env.API_CORS_ORIGINS.split(",").map((o) => o.trim());
      if (corsOrigins.includes("*")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["API_CORS_ORIGINS"],
          message: "Wildcard '*' is not allowed in API_CORS_ORIGINS in production.",
        });
      }
    }
  });

export type ApiEnv = Omit<
  z.infer<typeof apiEnvSchema>,
  "JWT_ACCESS_SECRET" | "AUTH_COOKIE_SECURE" | "AUTH_TRUST_X_REAL_IP" | "CREDENTIAL_ENCRYPTION_KEY"
> & {
  AUTH_TRUST_X_REAL_IP: boolean;
  JWT_ACCESS_SECRET: string;
  AUTH_COOKIE_SECURE: boolean;
  JWT_SECRET_IS_EPHEMERAL: boolean;
  CREDENTIAL_ENCRYPTION_KEY: string;
  CREDENTIAL_ENCRYPTION_KEY_PREVIOUS_LIST: string[];
  ENCRYPTION_KEY_IS_EPHEMERAL: boolean;
};

let cachedEnv: ApiEnv | undefined;

export function getApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const resolve = (raw: Record<string, string | undefined>): ApiEnv => {
    const parsed = parseEnv(apiEnvSchema, raw, "API environment");
    const isEphemeral = !parsed.JWT_ACCESS_SECRET;
    const isEncEphemeral = !parsed.CREDENTIAL_ENCRYPTION_KEY;
    return {
      ...parsed,
      // Never use a weak hardcoded secret: generate a CSPRNG ephemeral key in dev/test only.
      JWT_ACCESS_SECRET: parsed.JWT_ACCESS_SECRET ?? randomBytes(48).toString("base64url"),
      JWT_SECRET_IS_EPHEMERAL: isEphemeral,
      CREDENTIAL_ENCRYPTION_KEY:
        parsed.CREDENTIAL_ENCRYPTION_KEY ?? randomBytes(32).toString("hex"),
      CREDENTIAL_ENCRYPTION_KEY_PREVIOUS_LIST: (parsed.CREDENTIAL_ENCRYPTION_KEY_PREVIOUS ?? "")
        .split(",")
        .map((k) => k.trim())
        .filter((k) => k.length >= 32),
      ENCRYPTION_KEY_IS_EPHEMERAL: isEncEphemeral,
      AUTH_TRUST_X_REAL_IP: parsed.AUTH_TRUST_X_REAL_IP ?? Boolean(raw.RAILWAY_ENVIRONMENT_ID),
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
