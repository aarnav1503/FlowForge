import { z, type ZodTypeAny, type ZodTypeDef, type ZodType } from "zod";
import { WORKFLOW_LIMITS } from "@flowforge/shared";
import { findPrototypePollutionKeys } from "./security.js";

/**
 * Browser-safe node contract entry point (`@flowforge/node-sdk/manifest`).
 * Must never import Node.js built-ins, crypto, or server-side execution handlers.
 */
export const NODE_CATEGORIES = [
  "trigger",
  "data",
  "logic",
  "network",
  "flow",
  "utility",
] as const;
export type NodeCategory = (typeof NODE_CATEGORIES)[number];

export const PORT_DATA_TYPES = [
  "any",
  "json",
  "object",
  "array",
  "string",
  "number",
  "boolean",
  "http_response",
  "trigger_payload",
  "signal",
] as const;
export type PortDataType = (typeof PORT_DATA_TYPES)[number];

export const SIDE_EFFECT_CLASSES = [
  "none",
  "internal_log",
  "wait",
  "external_read",
  "external_write",
] as const;
export type SideEffectClass = (typeof SIDE_EFFECT_CLASSES)[number];

export const SIMULATION_POLICIES = [
  "passthrough",
  "execute_pure",
  "mock_required",
  "fast_forward",
] as const;
export type SimulationPolicy = (typeof SIMULATION_POLICIES)[number];

export const CREDENTIAL_TYPES = [
  "bearer_token",
  "api_key",
  "basic_auth",
  "hmac_secret",
] as const;
export type NodeCredentialType = (typeof CREDENTIAL_TYPES)[number];

export interface NodePortDefinition {
  id: string;
  label: string;
  dataType: PortDataType;
  required?: boolean;
  multiple?: boolean;
  description?: string;
}

export interface NodeCredentialSlot {
  slot: string;
  label: string;
  allowedTypes: NodeCredentialType[];
  required: boolean;
}

export interface NodeDocumentationMeta {
  summary?: string;
  usageNotes?: string;
  examples?: Array<{
    title: string;
    description?: string;
    config: Record<string, unknown>;
  }>;
  docsUrl?: string;
}

export interface NodeDeprecationMeta {
  deprecated: boolean;
  sinceVersion?: string;
  replacedBy?: {
    type: string;
    version: number;
  };
  reason?: string;
}

export interface NodeCompatibilityMeta {
  minSchemaVersion: string;
  maxSchemaVersion?: string;
  minEngineVersion?: string;
}

export interface NodeRetryPolicyDefaults {
  maxAttempts: number;
  backoffMs: number;
  backoffStrategy: "fixed" | "exponential";
  idempotentByDefault: boolean;
}

export interface NodeManifest<TConfig = unknown> {
  type: string;
  version: number;
  displayName: string;
  description: string;
  category: NodeCategory;
  icon: string;
  isTrigger: boolean;
  inputs: NodePortDefinition[];
  outputs: NodePortDefinition[];
  configSchema: ZodType<TConfig, ZodTypeDef, unknown>;
  defaultConfig: TConfig;
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  defaultRetryPolicy: NodeRetryPolicyDefaults;
  sideEffectClass: SideEffectClass;
  simulationPolicy: SimulationPolicy;
  credentialSlots?: NodeCredentialSlot[];
  documentation?: NodeDocumentationMeta;
  deprecation?: NodeDeprecationMeta;
  compatibility: NodeCompatibilityMeta;
}

/**
 * Pure JSON-serializable representation returned by API node discovery endpoints.
 * Guaranteed free of Zod instances, functions, secrets, and runtime implementations.
 */
export interface SerializableNodeManifest {
  type: string;
  version: number;
  displayName: string;
  description: string;
  category: NodeCategory;
  icon: string;
  isTrigger: boolean;
  inputs: NodePortDefinition[];
  outputs: NodePortDefinition[];
  configJsonSchema: Record<string, unknown>;
  defaultConfig: Record<string, unknown>;
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  defaultRetryPolicy: NodeRetryPolicyDefaults;
  sideEffectClass: SideEffectClass;
  simulationPolicy: SimulationPolicy;
  credentialSlots: NodeCredentialSlot[];
  documentation?: NodeDocumentationMeta;
  deprecation: NodeDeprecationMeta;
  compatibility: NodeCompatibilityMeta;
}

const NODE_TYPE_REGEX = /^[a-z][a-z0-9_]{1,63}$/;
const PORT_ID_REGEX = /^[a-z][a-z0-9_]{0,63}$/;

export const nodePortDefinitionSchema = z
  .object({
    id: z.string().regex(PORT_ID_REGEX, "Port id must be snake_case."),
    label: z.string().trim().min(1).max(64),
    dataType: z.enum(PORT_DATA_TYPES),
    required: z.boolean().optional(),
    multiple: z.boolean().optional(),
    description: z.string().max(300).optional(),
  })
  .strict();

export const nodeManifestMetaSchema = z
  .object({
    type: z.string().regex(NODE_TYPE_REGEX, "Node type must be snake_case (2..64 chars)."),
    version: z.number().int().min(1).max(1000),
    displayName: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(500),
    category: z.enum(NODE_CATEGORIES),
    icon: z.string().trim().min(1).max(64),
    isTrigger: z.boolean(),
    inputs: z.array(nodePortDefinitionSchema).max(16),
    outputs: z.array(nodePortDefinitionSchema).max(16),
    defaultTimeoutMs: z.number().int().min(100).max(WORKFLOW_LIMITS.maxHttpTimeoutMs),
    maxTimeoutMs: z.number().int().min(100).max(WORKFLOW_LIMITS.maxHttpTimeoutMs),
    defaultRetryPolicy: z
      .object({
        maxAttempts: z.number().int().min(1).max(5),
        backoffMs: z.number().int().min(100).max(60_000),
        backoffStrategy: z.enum(["fixed", "exponential"]),
        idempotentByDefault: z.boolean(),
      })
      .strict(),
    sideEffectClass: z.enum(SIDE_EFFECT_CLASSES),
    simulationPolicy: z.enum(SIMULATION_POLICIES),
    credentialSlots: z
      .array(
        z
          .object({
            slot: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
            label: z.string().trim().min(1).max(64),
            allowedTypes: z.array(z.enum(CREDENTIAL_TYPES)).min(1),
            required: z.boolean(),
          })
          .strict(),
      )
      .optional(),
    documentation: z
      .object({
        summary: z.string().max(1000).optional(),
        usageNotes: z.string().max(2000).optional(),
        examples: z
          .array(
            z
              .object({
                title: z.string().min(1).max(100),
                description: z.string().max(300).optional(),
                config: z.record(z.unknown()),
              })
              .strict(),
          )
          .max(10)
          .optional(),
        docsUrl: z.string().url().optional(),
      })
      .strict()
      .optional(),
    deprecation: z
      .object({
        deprecated: z.boolean(),
        sinceVersion: z.string().max(32).optional(),
        replacedBy: z
          .object({
            type: z.string().regex(NODE_TYPE_REGEX),
            version: z.number().int().min(1),
          })
          .strict()
          .optional(),
        reason: z.string().max(500).optional(),
      })
      .strict()
      .optional(),
    compatibility: z
      .object({
        minSchemaVersion: z.string().min(1).max(16),
        maxSchemaVersion: z.string().min(1).max(16).optional(),
        minEngineVersion: z.string().min(1).max(32).optional(),
      })
      .strict(),
  })
  .strict();

export function arePortDataTypesCompatible(
  sourceType: PortDataType,
  targetType: PortDataType,
): boolean {
  if (sourceType === "any" || targetType === "any") return true;
  if (sourceType === targetType) return true;
  if (targetType === "json") {
    return (
      sourceType === "object" ||
      sourceType === "array" ||
      sourceType === "string" ||
      sourceType === "number" ||
      sourceType === "boolean" ||
      sourceType === "http_response" ||
      sourceType === "trigger_payload"
    );
  }
  if (targetType === "object") {
    return sourceType === "http_response" || sourceType === "trigger_payload";
  }
  return false;
}

/**
 * Deterministic, dependency-free converter from Zod v3 schemas into JSON Schema
 * suitable for browser discovery, form hints, and API docs.
 */
export function zodSchemaToJsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  const def = (schema as unknown as { _def: Record<string, unknown> })._def;
  const typeName = def.typeName as string | undefined;

  switch (typeName) {
    case "ZodOptional":
      return zodSchemaToJsonSchema(def.innerType as ZodTypeAny);
    case "ZodNullable": {
      const inner = zodSchemaToJsonSchema(def.innerType as ZodTypeAny);
      return { anyOf: [inner, { type: "null" }] };
    }
    case "ZodDefault": {
      const inner = zodSchemaToJsonSchema(def.innerType as ZodTypeAny);
      const defaultGetter = def.defaultValue as (() => unknown) | undefined;
      return {
        ...inner,
        ...(defaultGetter ? { default: defaultGetter() } : {}),
      };
    }
    case "ZodEffects":
      return zodSchemaToJsonSchema(def.schema as ZodTypeAny);
    case "ZodString":
      return { type: "string" };
    case "ZodNumber":
      return { type: "number" };
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodLiteral":
      return { const: def.value };
    case "ZodEnum":
      return { type: "string", enum: def.values };
    case "ZodArray":
      return {
        type: "array",
        items: zodSchemaToJsonSchema(def.type as ZodTypeAny),
      };
    case "ZodRecord":
      return {
        type: "object",
        additionalProperties: zodSchemaToJsonSchema(def.valueType as ZodTypeAny),
      };
    case "ZodObject": {
      const shapeFn = def.shape as (() => Record<string, ZodTypeAny>) | undefined;
      const shape = shapeFn ? shapeFn() : {};
      const properties: Record<string, unknown> = {};
      const required: string[] = [];

      for (const [key, propSchema] of Object.entries(shape)) {
        properties[key] = zodSchemaToJsonSchema(propSchema);
        if (!propSchema.isOptional()) {
          required.push(key);
        }
      }

      return {
        type: "object",
        properties,
        ...(required.length > 0 ? { required } : {}),
        additionalProperties: def.unknownKeys === "strict" ? false : true,
      };
    }
    case "ZodUnion":
    case "ZodDiscriminatedUnion": {
      const options = (def.options as ZodTypeAny[] | undefined) ?? [];
      return { anyOf: options.map((opt) => zodSchemaToJsonSchema(opt)) };
    }
    case "ZodLazy":
      return { type: "object", description: "Recursive structured rule group" };
    default:
      return {};
  }
}

export function serializeNodeManifest<TConfig>(
  manifest: NodeManifest<TConfig>,
): SerializableNodeManifest {
  return {
    type: manifest.type,
    version: manifest.version,
    displayName: manifest.displayName,
    description: manifest.description,
    category: manifest.category,
    icon: manifest.icon,
    isTrigger: manifest.isTrigger,
    inputs: manifest.inputs.map((port) => ({ ...port })),
    outputs: manifest.outputs.map((port) => ({ ...port })),
    configJsonSchema: zodSchemaToJsonSchema(manifest.configSchema),
    defaultConfig: structuredClone(manifest.defaultConfig) as Record<string, unknown>,
    defaultTimeoutMs: manifest.defaultTimeoutMs,
    maxTimeoutMs: manifest.maxTimeoutMs,
    defaultRetryPolicy: { ...manifest.defaultRetryPolicy },
    sideEffectClass: manifest.sideEffectClass,
    simulationPolicy: manifest.simulationPolicy,
    credentialSlots: (manifest.credentialSlots ?? []).map((slot) => ({
      ...slot,
      allowedTypes: [...slot.allowedTypes],
    })),
    ...(manifest.documentation ? { documentation: structuredClone(manifest.documentation) } : {}),
    deprecation: manifest.deprecation
      ? { ...manifest.deprecation }
      : { deprecated: false },
    compatibility: { ...manifest.compatibility },
  };
}

export function validateNodeManifest(manifest: NodeManifest): string[] {
  const errors: string[] = [];

  const metaCandidate = {
    type: manifest.type,
    version: manifest.version,
    displayName: manifest.displayName,
    description: manifest.description,
    category: manifest.category,
    icon: manifest.icon,
    isTrigger: manifest.isTrigger,
    inputs: manifest.inputs,
    outputs: manifest.outputs,
    defaultTimeoutMs: manifest.defaultTimeoutMs,
    maxTimeoutMs: manifest.maxTimeoutMs,
    defaultRetryPolicy: manifest.defaultRetryPolicy,
    sideEffectClass: manifest.sideEffectClass,
    simulationPolicy: manifest.simulationPolicy,
    credentialSlots: manifest.credentialSlots,
    documentation: manifest.documentation,
    deprecation: manifest.deprecation,
    compatibility: manifest.compatibility,
  };

  const parsedMeta = nodeManifestMetaSchema.safeParse(metaCandidate);
  if (!parsedMeta.success) {
    for (const issue of parsedMeta.error.issues) {
      errors.push(`${issue.path.join(".") || "(manifest)"}: ${issue.message}`);
    }
  }

  if (manifest.defaultTimeoutMs > manifest.maxTimeoutMs) {
    errors.push("defaultTimeoutMs must be less than or equal to maxTimeoutMs.");
  }

  if (manifest.isTrigger && manifest.inputs.some((p) => p.required !== false)) {
    errors.push("Trigger nodes must not declare required input ports.");
  }

  const inputIds = new Set<string>();
  for (const port of manifest.inputs) {
    if (inputIds.has(port.id)) {
      errors.push(`Duplicate input port id "${port.id}".`);
    }
    inputIds.add(port.id);
  }

  const outputIds = new Set<string>();
  for (const port of manifest.outputs) {
    if (outputIds.has(port.id)) {
      errors.push(`Duplicate output port id "${port.id}".`);
    }
    outputIds.add(port.id);
  }

  if (!manifest.configSchema || typeof manifest.configSchema.safeParse !== "function") {
    errors.push("configSchema must be a valid Zod schema.");
  } else {
    const pollution = findPrototypePollutionKeys(manifest.defaultConfig, "defaultConfig");
    for (const v of pollution) {
      errors.push(`Forbidden key "${v.key}" in ${v.path}.`);
    }
    const defaultCheck = manifest.configSchema.safeParse(manifest.defaultConfig);
    if (!defaultCheck.success) {
      for (const issue of defaultCheck.error.issues) {
        errors.push(`defaultConfig.${issue.path.join(".")}: ${issue.message}`);
      }
    }
  }

  // Ensure no runtime handlers leaked onto the manifest object.
  const record = manifest as unknown as Record<string, unknown>;
  if ("execute" in record || "simulate" in record || "validateConfig" in record) {
    errors.push("Manifest must not contain runtime handlers (execute, simulate, validateConfig).");
  }

  return errors;
}

export * from "./security.js";
export * from "./registry.js";
export * from "./core-nodes/index.js";
