import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseEnv, redisEnvSchema } from "./env.js";

describe("parseEnv", () => {
  it("parses valid values and applies defaults", () => {
    const parsed = parseEnv(redisEnvSchema, {});
    expect(parsed.REDIS_HOST).toBe("localhost");
    expect(parsed.REDIS_PORT).toBe(6379);
  });

  it("coerces valid port strings", () => {
    const parsed = parseEnv(redisEnvSchema, { REDIS_PORT: "6380" });
    expect(parsed.REDIS_PORT).toBe(6380);
  });

  it("throws a clear message without leaking unrelated secret values", () => {
    const schema = z.object({
      DATABASE_URL: z.string().url(),
      SECRET_KEY: z.string().min(16),
    });

    expect(() =>
      parseEnv(schema, {
        DATABASE_URL: "not-a-url",
        SECRET_KEY: "tiny-secret",
      }),
    ).toThrow(/DATABASE_URL/);

    let errorMessage = "";
    try {
      parseEnv(schema, {
        DATABASE_URL: "not-a-url",
        SECRET_KEY: "super-sensitive-short",
      });
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }
    expect(errorMessage).not.toContain("super-sensitive-short");
  });
});
