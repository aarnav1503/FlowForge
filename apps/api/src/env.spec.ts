import { describe, expect, it } from "vitest";
import { getApiEnv } from "./env";

describe("api environment validation", () => {
  const baseEnv = {
    DATABASE_URL: "postgresql://flowforge:pass@localhost:5432/flowforge",
  };

  it("fails fast in production when JWT_ACCESS_SECRET is missing", () => {
    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("rejects short JWT_ACCESS_SECRET values", () => {
    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "too-short",
      }),
    ).toThrow(/32/);
  });

  it("uses an ephemeral CSPRNG secret in development when omitted", () => {
    const first = getApiEnv({ ...baseEnv, NODE_ENV: "development" });
    const second = getApiEnv({ ...baseEnv, NODE_ENV: "development" });
    expect(first.JWT_SECRET_IS_EPHEMERAL).toBe(true);
    expect(first.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(first.JWT_ACCESS_SECRET).not.toBe(second.JWT_ACCESS_SECRET);
  });

  it("keeps canonical API port 3001 as default", () => {
    const env = getApiEnv({ ...baseEnv, NODE_ENV: "test" });
    expect(env.API_PORT).toBe(3001);
  });

  it("defaults AUTH_COOKIE_SECURE to true in production and false in development", () => {
    const prod = getApiEnv({
      ...baseEnv,
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "k9LmN2pQ5rS8tV1wX4yZ7aB0cD3eF6gH9jK2mN5pQ8rS1tV4",
      CREDENTIAL_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    });
    const dev = getApiEnv({ ...baseEnv, NODE_ENV: "development" });
    expect(prod.AUTH_COOKIE_SECURE).toBe(true);
    expect(dev.AUTH_COOKIE_SECURE).toBe(false);
  });

  it("rejects placeholder/weak secrets, insecure cookies, and wildcard CORS in production", () => {
    const strongJwt = "k9LmN2pQ5rS8tV1wX4yZ7aB0cD3eF6gH9jK2mN5pQ8rS1tV4";
    const strongEnc = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "replace_with_at_least_32_random_characters_in_local_env",
        CREDENTIAL_ENCRYPTION_KEY: strongEnc,
      }),
    ).toThrow(/placeholder|weak/i);

    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "a".repeat(48),
        CREDENTIAL_ENCRYPTION_KEY: strongEnc,
      }),
    ).toThrow(/placeholder|weak/i);

    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: strongJwt,
        CREDENTIAL_ENCRYPTION_KEY: strongEnc,
        AUTH_COOKIE_SECURE: "false",
      }),
    ).toThrow(/AUTH_COOKIE_SECURE/);

    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: strongJwt,
        CREDENTIAL_ENCRYPTION_KEY: strongEnc,
        API_CORS_ORIGINS: "*",
      }),
    ).toThrow(/Wildcard/);
  });

  it("fails fast in production when CREDENTIAL_ENCRYPTION_KEY is missing", () => {
    expect(() =>
      getApiEnv({
        ...baseEnv,
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "k9LmN2pQ5rS8tV1wX4yZ7aB0cD3eF6gH9jK2mN5pQ8rS1tV4",
      }),
    ).toThrow(/CREDENTIAL_ENCRYPTION_KEY/);
  });
});
