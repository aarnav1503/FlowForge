import { describe, expect, it } from "vitest";
import { NodeExecutionError } from "./runtime.js";

describe("@flowforge/node-sdk baseline", () => {
  it("constructs NodeExecutionError with structured metadata", () => {
    const err = new NodeExecutionError("HTTP_TIMEOUT", "Request timed out", {
      retryable: true,
      category: "timeout",
    });
    expect(err.code).toBe("HTTP_TIMEOUT");
    expect(err.options.retryable).toBe(true);
    expect(err.options.category).toBe("timeout");
  });
});
