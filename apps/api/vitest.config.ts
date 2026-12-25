import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts", "src/**/*.test.ts"],
    // Integration suites register many users from one address; rate limiting itself
    // is tested with its own limits in auth-rate-limit.integration.spec.ts.
    env: {
      AUTH_RATE_LIMIT_LOGIN_IP_MAX: "100000",
      AUTH_RATE_LIMIT_REGISTER_IP_MAX: "100000",
      AUTH_RATE_LIMIT_REFRESH_IP_MAX: "100000",
    },
  },
});
