import { HttpStatus, Injectable } from "@nestjs/common";
import {
  createCoreNodeRegistry,
  NodeRegistryError,
  type ConnectionValidationInput,
  type NodeListFilter,
  type NodeManifestRegistry,
  type SerializableNodeManifest,
} from "@flowforge/node-sdk/manifest";
import type { KnownNodePortSpec } from "@flowforge/workflow-schema";
import { AppHttpException } from "../common/app-error";

@Injectable()
export class NodesService {
  private readonly registry: NodeManifestRegistry;

  constructor() {
    this.registry = createCoreNodeRegistry();
  }

  listNodes(filter: NodeListFilter = {}): {
    items: SerializableNodeManifest[];
    total: number;
  } {
    const items = this.registry.toSerializableList(filter);
    return { items, total: items.length };
  }

  getNodeVersions(type: string): {
    type: string;
    versions: number[];
    latestVersion: number;
    manifests: SerializableNodeManifest[];
  } {
    try {
      const manifests = this.registry.listByType(type).map((m) =>
        this.registry.toSerializable(m.type, m.version),
      );
      const versions = manifests.map((m) => m.version);
      return {
        type,
        versions,
        latestVersion: versions[versions.length - 1]!,
        manifests,
      };
    } catch (err) {
      this.rethrowRegistryError(err);
    }
  }

  getNodeManifest(type: string, version: number): SerializableNodeManifest {
    try {
      return this.registry.toSerializable(type, version);
    } catch (err) {
      this.rethrowRegistryError(err);
    }
  }

  validateNodeConfig(
    type: string,
    version: number,
    config: unknown,
    connection?: ConnectionValidationInput,
  ) {
    const configResult = this.registry.validateNodeConfig(type, version, config);
    if (!connection) {
      return configResult;
    }

    const connectionResult = this.registry.validateConnection(connection);
    const errors = [...configResult.errors, ...connectionResult.errors];
    return {
      ...configResult,
      valid: errors.length === 0,
      errors,
      connectionValid: connectionResult.valid,
    };
  }

  getKnownNodePortSpecs(): KnownNodePortSpec[] {
    return this.registry.toKnownNodePortSpecs();
  }

  getRegistry(): NodeManifestRegistry {
    return this.registry;
  }

  private rethrowRegistryError(err: unknown): never {
    if (err instanceof NodeRegistryError) {
      if (err.code === "NODE_TYPE_NOT_FOUND" || err.code === "NODE_VERSION_UNSUPPORTED") {
        throw new AppHttpException(HttpStatus.NOT_FOUND, err.code, err.message, err.details);
      }
      throw new AppHttpException(HttpStatus.BAD_REQUEST, err.code, err.message, err.details);
    }
    throw err;
  }
}
