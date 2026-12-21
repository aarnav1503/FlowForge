import type { NodeCredentialType } from "./manifest.js";

/**
 * Minimal, vendor-neutral integration provider abstraction for future adapters.
 * NOTE: The full encrypted Credential Vault is scheduled for a subsequent phase.
 * Integrations reference credentials strictly by UUID (`credentialRefId`) and
 * never store or expose raw secret values.
 */
export const INTEGRATION_CAPABILITIES = [
  "read",
  "write",
  "webhook_verify",
  "oauth_refresh",
  "polling",
] as const;
export type IntegrationCapability = (typeof INTEGRATION_CAPABILITIES)[number];

export interface IntegrationProviderManifest {
  id: string;
  displayName: string;
  description: string;
  authTypes: readonly NodeCredentialType[];
  capabilities: readonly IntegrationCapability[];
  docsUrl?: string;
}

export interface IntegrationConnectionRef {
  connectionId: string;
  workspaceId: string;
  providerId: string;
  displayName: string;
  /** Reference UUID pointing to an encrypted credential (never a raw secret). */
  credentialRefId: string | null;
  metadata?: Record<string, string | number | boolean>;
}

export interface IntegrationValidationResult {
  valid: boolean;
  errorCode?: string;
  message?: string;
}

export interface IntegrationAdapter {
  readonly manifest: IntegrationProviderManifest;
  supportsCapability: (capability: IntegrationCapability) => boolean;
  validateConnection: (
    connection: IntegrationConnectionRef,
  ) => Promise<IntegrationValidationResult>;
}

export class IntegrationRegistry {
  private readonly adapters = new Map<string, IntegrationAdapter>();

  register(adapter: IntegrationAdapter): this {
    const id = adapter.manifest.id.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(id)) {
      throw new Error(`Invalid integration provider id "${adapter.manifest.id}".`);
    }
    if (this.adapters.has(id)) {
      throw new Error(`Integration provider "${id}" is already registered.`);
    }
    this.adapters.set(id, adapter);
    return this;
  }

  get(providerId: string): IntegrationAdapter | undefined {
    return this.adapters.get(providerId.trim().toLowerCase());
  }

  listManifests(): IntegrationProviderManifest[] {
    return [...this.adapters.values()]
      .map((a) => ({
        ...a.manifest,
        authTypes: [...a.manifest.authTypes],
        capabilities: [...a.manifest.capabilities],
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
