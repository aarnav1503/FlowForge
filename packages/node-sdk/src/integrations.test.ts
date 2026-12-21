import { describe, expect, it } from "vitest";
import { IntegrationRegistry, type IntegrationAdapter } from "./integrations.js";

describe("IntegrationRegistry", () => {
  const sampleAdapter: IntegrationAdapter = {
    manifest: {
      id: "webhook_generic",
      displayName: "Generic Webhook",
      description: "Verifies signed incoming HTTP webhooks using credential references.",
      authTypes: ["hmac_secret", "api_key"],
      capabilities: ["webhook_verify"],
    },
    supportsCapability: (cap) => cap === "webhook_verify",
    validateConnection: async (ref) =>
      ref.credentialRefId
        ? { valid: true }
        : { valid: false, errorCode: "CREDENTIAL_REF_REQUIRED", message: "Missing credential ref." },
  };

  it("registers adapters, rejects duplicates, and exposes safe manifest metadata", async () => {
    const registry = new IntegrationRegistry();
    registry.register(sampleAdapter);

    expect(() => registry.register(sampleAdapter)).toThrow(/already registered/);
    expect(registry.listManifests()).toHaveLength(1);
    expect(registry.listManifests()[0]?.id).toBe("webhook_generic");

    const adapter = registry.get("webhook_generic")!;
    expect(adapter.supportsCapability("webhook_verify")).toBe(true);
    expect(adapter.supportsCapability("polling")).toBe(false);

    const missing = await adapter.validateConnection({
      connectionId: "conn-1",
      workspaceId: "ws-1",
      providerId: "webhook_generic",
      displayName: "Test",
      credentialRefId: null,
    });
    expect(missing.valid).toBe(false);
    expect(missing.errorCode).toBe("CREDENTIAL_REF_REQUIRED");
  });
});
