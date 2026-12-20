import type { KnownNodePortSpec, ValidationIssue } from "@flowforge/workflow-schema";
import {
  arePortDataTypesCompatible,
  serializeNodeManifest,
  validateNodeManifest,
  type NodeCategory,
  type NodeManifest,
  type SerializableNodeManifest,
} from "./manifest.js";
import { findPrototypePollutionKeys } from "./security.js";

export type NodeRegistryErrorCode =
  | "INVALID_MANIFEST"
  | "DUPLICATE_NODE_REGISTRATION"
  | "NODE_TYPE_NOT_FOUND"
  | "NODE_VERSION_UNSUPPORTED"
  | "NODE_RUNTIME_NOT_REGISTERED";

export class NodeRegistryError extends Error {
  constructor(
    public readonly code: NodeRegistryErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "NodeRegistryError";
  }
}

export interface NodeListFilter {
  category?: NodeCategory;
  includeDeprecated?: boolean;
}

export interface NodeConfigValidationResult {
  valid: boolean;
  type: string;
  version: number;
  normalizedConfig?: Record<string, unknown>;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ConnectionValidationInput {
  sourceType: string;
  sourceVersion: number;
  sourceHandle: string;
  targetType: string;
  targetVersion: number;
  targetHandle: string;
}

export interface ConnectionValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
}

const CATEGORY_ORDER: Record<NodeCategory, number> = {
  trigger: 1,
  network: 2,
  logic: 3,
  data: 4,
  flow: 5,
  utility: 6,
};

function makeKey(type: string, version: number): string {
  return `${type}@${version}`;
}

/**
 * Central, deterministic, browser-safe registry of versioned node manifests.
 * Designed so internal core nodes and future third-party node packages
 * register through the exact same contract without modifying the registry or engine.
 */
export class NodeManifestRegistry {
  private readonly manifests = new Map<string, NodeManifest>();
  private readonly versionsByType = new Map<string, number[]>();

  register<TConfig>(manifest: NodeManifest<TConfig>): this {
    const validationErrors = validateNodeManifest(manifest as NodeManifest);
    if (validationErrors.length > 0) {
      throw new NodeRegistryError(
        "INVALID_MANIFEST",
        `Invalid manifest for "${manifest.type}" version ${manifest.version}: ${validationErrors.join("; ")}`,
        { errors: validationErrors },
      );
    }

    const key = makeKey(manifest.type, manifest.version);
    if (this.manifests.has(key)) {
      throw new NodeRegistryError(
        "DUPLICATE_NODE_REGISTRATION",
        `Node "${manifest.type}" version ${manifest.version} is already registered.`,
      );
    }

    this.manifests.set(key, manifest as NodeManifest);
    const existingVersions = this.versionsByType.get(manifest.type) ?? [];
    existingVersions.push(manifest.version);
    existingVersions.sort((a, b) => a - b);
    this.versionsByType.set(manifest.type, existingVersions);
    return this;
  }

  hasType(type: string): boolean {
    return this.versionsByType.has(type);
  }

  getVersions(type: string): number[] {
    const versions = this.versionsByType.get(type);
    return versions ? [...versions] : [];
  }

  get(type: string, version: number): NodeManifest | undefined {
    return this.manifests.get(makeKey(type, version));
  }

  getOrThrow(type: string, version: number): NodeManifest {
    if (!this.hasType(type)) {
      throw new NodeRegistryError(
        "NODE_TYPE_NOT_FOUND",
        `Unknown node type "${type}".`,
        { type },
      );
    }
    const manifest = this.manifests.get(makeKey(type, version));
    if (!manifest) {
      throw new NodeRegistryError(
        "NODE_VERSION_UNSUPPORTED",
        `Node "${type}" does not support version ${version}. Supported versions: ${this.getVersions(type).join(", ")}.`,
        { type, version, supportedVersions: this.getVersions(type) },
      );
    }
    return manifest;
  }

  /**
   * Deterministic list ordering: category order, then type (A-Z), then version (asc).
   */
  list(filter: NodeListFilter = {}): NodeManifest[] {
    const items: NodeManifest[] = [];
    for (const manifest of this.manifests.values()) {
      if (filter.category && manifest.category !== filter.category) continue;
      if (!filter.includeDeprecated && manifest.deprecation?.deprecated) continue;
      items.push(manifest);
    }

    items.sort((a, b) => {
      const catDiff = CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
      if (catDiff !== 0) return catDiff;
      const typeDiff = a.type.localeCompare(b.type);
      if (typeDiff !== 0) return typeDiff;
      return a.version - b.version;
    });

    return items;
  }

  listByType(type: string): NodeManifest[] {
    const versions = this.getVersions(type);
    if (versions.length === 0) {
      throw new NodeRegistryError(
        "NODE_TYPE_NOT_FOUND",
        `Unknown node type "${type}".`,
        { type },
      );
    }
    return versions.map((version) => this.getOrThrow(type, version));
  }

  toSerializable(type: string, version: number): SerializableNodeManifest {
    return serializeNodeManifest(this.getOrThrow(type, version));
  }

  toSerializableList(filter: NodeListFilter = {}): SerializableNodeManifest[] {
    return this.list(filter).map((manifest) => serializeNodeManifest(manifest));
  }

  toKnownNodePortSpecs(): KnownNodePortSpec[] {
    return this.list({ includeDeprecated: true }).map((manifest) => ({
      type: manifest.type,
      version: manifest.version,
      isTrigger: manifest.isTrigger,
      inputs: manifest.inputs.map((p) => p.id),
      outputs: manifest.outputs.map((p) => p.id),
    }));
  }

  validateNodeConfig(type: string, version: number, rawConfig: unknown): NodeConfigValidationResult {
    const errors: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    if (!this.hasType(type)) {
      return {
        valid: false,
        type,
        version,
        errors: [
          {
            severity: "error",
            code: "UNKNOWN_NODE_TYPE",
            message: `Unsupported node type "${type}".`,
            fieldPath: "type",
          },
        ],
        warnings,
      };
    }

    const manifest = this.get(type, version);
    if (!manifest) {
      return {
        valid: false,
        type,
        version,
        errors: [
          {
            severity: "error",
            code: "NODE_VERSION_UNSUPPORTED",
            message: `Node "${type}" does not support version ${version}. Supported versions: ${this.getVersions(type).join(", ")}.`,
            fieldPath: "version",
          },
        ],
        warnings,
      };
    }

    if (rawConfig === null || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
      return {
        valid: false,
        type,
        version,
        errors: [
          {
            severity: "error",
            code: "NODE_CONFIG_INVALID",
            message: "Node config must be a JSON object.",
            fieldPath: "config",
          },
        ],
        warnings,
      };
    }

    const pollution = findPrototypePollutionKeys(rawConfig, "config");
    if (pollution.length > 0) {
      for (const violation of pollution) {
        errors.push({
          severity: "error",
          code: "FORBIDDEN_CONFIG_KEY",
          message: `Forbidden key "${violation.key}" is not permitted in node configuration.`,
          fieldPath: violation.path,
        });
      }
      return { valid: false, type, version, errors, warnings };
    }

    const parsed = manifest.configSchema.safeParse(rawConfig);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({
          severity: "error",
          code: "NODE_CONFIG_INVALID",
          message: issue.message,
          fieldPath: issue.path.length > 0 ? `config.${issue.path.join(".")}` : "config",
        });
      }
      return { valid: false, type, version, errors, warnings };
    }

    if (manifest.deprecation?.deprecated) {
      warnings.push({
        severity: "warning",
        code: "NODE_DEPRECATED",
        message: manifest.deprecation.reason ?? `Node "${type}" version ${version} is deprecated.`,
      });
    }

    return {
      valid: true,
      type,
      version,
      normalizedConfig: parsed.data as Record<string, unknown>,
      errors,
      warnings,
    };
  }

  validateConnection(input: ConnectionValidationInput): ConnectionValidationResult {
    const errors: ValidationIssue[] = [];

    let sourceManifest: NodeManifest | undefined;
    let targetManifest: NodeManifest | undefined;

    try {
      sourceManifest = this.getOrThrow(input.sourceType, input.sourceVersion);
    } catch (err) {
      errors.push({
        severity: "error",
        code: err instanceof NodeRegistryError ? err.code : "UNKNOWN_NODE_TYPE",
        message: err instanceof Error ? err.message : "Invalid source node.",
        fieldPath: "source",
      });
    }

    try {
      targetManifest = this.getOrThrow(input.targetType, input.targetVersion);
    } catch (err) {
      errors.push({
        severity: "error",
        code: err instanceof NodeRegistryError ? err.code : "UNKNOWN_NODE_TYPE",
        message: err instanceof Error ? err.message : "Invalid target node.",
        fieldPath: "target",
      });
    }

    if (!sourceManifest || !targetManifest) {
      return { valid: false, errors };
    }

    const sourcePort = sourceManifest.outputs.find((p) => p.id === input.sourceHandle);
    if (!sourcePort) {
      errors.push({
        severity: "error",
        code: "EDGE_INVALID_PORT",
        message: `Node "${sourceManifest.type}@${sourceManifest.version}" has no output port "${input.sourceHandle}".`,
        fieldPath: "sourceHandle",
      });
    }

    const targetPort = targetManifest.inputs.find((p) => p.id === input.targetHandle);
    if (!targetPort) {
      errors.push({
        severity: "error",
        code: "EDGE_INVALID_PORT",
        message: `Node "${targetManifest.type}@${targetManifest.version}" has no input port "${input.targetHandle}".`,
        fieldPath: "targetHandle",
      });
    }

    if (sourcePort && targetPort) {
      if (!arePortDataTypesCompatible(sourcePort.dataType, targetPort.dataType)) {
        errors.push({
          severity: "error",
          code: "EDGE_INCOMPATIBLE_PORT_TYPE",
          message: `Output port "${sourcePort.id}" (${sourcePort.dataType}) is incompatible with input port "${targetPort.id}" (${targetPort.dataType}).`,
          fieldPath: "targetHandle",
        });
      }
    }

    return { valid: errors.length === 0, errors };
  }
}

export { NodeManifestRegistry as NodeRegistry };
