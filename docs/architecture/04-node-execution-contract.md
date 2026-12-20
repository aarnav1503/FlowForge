# 04 — Node Definition, Registry & Runtime Contract

> Status: **Phase 3 Implemented (Registry, 7 Core Node Manifests & Runtime Contracts)**  
> Target package: `packages/node-sdk`  
> Dual entry points: `@flowforge/node-sdk/manifest` (browser-safe) & `@flowforge/node-sdk/runtime` (server-only)

> **Phase 3 Catalogue Alignment Note:** Phase 0 originally drafted `set_data` and `log` in the initial 7 nodes. Per Phase 3 approval, the canonical 7 initial core nodes are **`manual_trigger`, `webhook_trigger`, `http_request`, `condition`, `transform`, `delay`, and `merge`**. Both `packages/node-sdk` and `packages/workflow-schema` are aligned to these exact 7 definitions (`set_data` and `log` are not registered in Phase 3).

---

## 1. Architecture Separation

1. **Browser-safe manifest layer (`@flowforge/node-sdk/manifest`)**
   - Contains `NodeManifest`, `SerializableNodeManifest`, `NodeManifestRegistry`, `createCoreNodeRegistry()`, Zod-to-JSON-Schema converter, prototype-pollution guards, and all 7 core node manifests.
   - Contains **zero** Node.js built-ins, **zero** secrets, and **zero** execution handlers.
2. **Server-only runtime layer (`@flowforge/node-sdk/runtime`)**
   - Contains `NodeExecutionContext`, `NodeSimulationContext`, `NodeRuntimeDefinition`, `NodeRuntimeRegistry`, `CredentialResolver`, `NodeLogger`, `NodeExecutionLimits`, `NodeExecutionMetadata`, and `NodeExecutionError`.
   - Never imported by `apps/web` and never exposed via discovery API responses.

---

## 2. Node Manifest Specification

Every registered node manifest provides:
- `type` (stable snake_case identifier) & `version` (positive integer)
- `displayName`, `description`, `category`, `icon`, `isTrigger`
- `inputs` / `outputs`: `NodePortDefinition[]` (`id`, `label`, `dataType`, `required?`, `multiple?`, `description?`)
- `configSchema` (Zod `.strict()` schema — rejects unknown keys) & `defaultConfig` (validated against `configSchema`)
- `defaultTimeoutMs`, `maxTimeoutMs`
- `defaultRetryPolicy` (`maxAttempts`, `backoffMs`, `backoffStrategy`, `idempotentByDefault`)
- `sideEffectClass` (`none | internal_log | wait | external_read | external_write`)
- `simulationPolicy` (`passthrough | execute_pure | mock_required | fast_forward`)
- `credentialSlots?` (metadata only — never raw secret values)
- `documentation?` (`summary`, `usageNotes`, `examples`, `docsUrl`)
- `deprecation?` (`deprecated`, `sinceVersion?`, `replacedBy?`, `reason?`)
- `compatibility` (`minSchemaVersion`, `maxSchemaVersion?`, `minEngineVersion?`)

### Serialization Rule
`serializeNodeManifest()` converts manifests into `SerializableNodeManifest` (replacing `configSchema` with deterministic JSON Schema `configJsonSchema`, deep-cloning defaults/docs, and stripping any function references).

---

## 3. Central Node Registry (`NodeManifestRegistry`)

- **Registration:** Validates metadata, unique port IDs, trigger required-input ban, timeout bounds, `defaultConfig` validity, prototype-pollution keys, and absence of runtime handlers. Rejects duplicate `(type, version)` registrations with `DUPLICATE_NODE_REGISTRATION`.
- **Lookup & Versioning:** `get(type, version)`, `getOrThrow(type, version)` (`NODE_TYPE_NOT_FOUND` / `NODE_VERSION_UNSUPPORTED`), `getVersions(type)`, `listByType(type)`.
- **Deterministic Listing:** Sorted by category order (`trigger -> network -> logic -> data -> flow -> utility`), then `type` ascending, then `version` ascending. Deprecated nodes are hidden by default unless `includeDeprecated: true`.
- **Centralized Validation:**
  - `validateNodeConfig(type, version, config)` — rejects unknown types/versions, non-object configs, prototype-pollution keys (`__proto__`, `constructor`, `prototype`), unknown config fields (`.strict()`), and Zod constraint violations; returns normalized config with explicit defaults applied.
  - `validateConnection(...)` — verifies both node versions exist, ports exist, and `PortDataType` values are compatible via `arePortDataTypesCompatible()`.
- **Schema Integration:** `toKnownNodePortSpecs()` feeds `@flowforge/workflow-schema`'s `validateWorkflowGraph()` directly (single source of truth).
- **Extensibility:** Future internal or third-party node packages register via `registry.register(manifest)` without changing the registry or execution engine.

---

## 4. Seven Core Nodes (v1)

| # | `type` (v1) | Category | Input Ports | Output Ports | Side Effect | Simulation | Retry Default | Timeout Default |
|---|---|---|---|---|---|---|---|---|
| 1 | `manual_trigger` | `trigger` | *(none)* | `output` (`trigger_payload`) | `none` | `passthrough` | `1` (idempotent) | `5s` |
| 2 | `webhook_trigger` | `trigger` | *(none)* | `output` (`trigger_payload`) | `none` | `passthrough` | `1` (idempotent) | `5s` |
| 3 | `http_request` | `network` | `input` (`json`) | `output` (`http_response`) | `external_write` | `mock_required` | `1` (`allowUnsafeRetry: false`) | `30s` (max `120s`) |
| 4 | `condition` | `logic` | `input` (`json`) | `true` (`json`), `false` (`json`) | `none` | `execute_pure` | `1` (idempotent) | `5s` |
| 5 | `transform` | `data` | `input` (`json`) | `output` (`object`) | `none` | `execute_pure` | `1` (idempotent) | `5s` |
| 6 | `delay` | `flow` | `input` (`any`) | `output` (`any`) | `wait` | `fast_forward` | `1` (idempotent) | `5s` (`100ms..24h` wait) |
| 7 | `merge` | `flow` | `input_a` (`any`), `input_b` (`any`) | `output` (`object`) | `none` | `execute_pure` | `1` (idempotent) | `5s` |

### Key Safety Rules
- **No `eval` / `Function` / arbitrary JS:** `condition` uses a bounded structured rule tree (max depth `4`, max `25` rules); `transform` uses declarative `{ targetKey, valueType: "literal"|"template", value }` mappings blocking prototype keys.
- **`http_request`:** URL must be `http://`, `https://`, or a template expression (`{{...}}`); signing/auth credentials use `credentialSlots` metadata only.
- **`delay`:** Validates `100ms <= totalMs <= 86400000ms (24h)`; runtime scheduling deferred to Phase 4.
- **`merge`:** Default `joinPolicy: "ANY_ACTIVE"` matching `03-workflow-schema.md`; supports `"keyed" | "array" | "shallow_merge"` output modes.
- **`webhook_trigger`:** Config holds policy/header names only; signing secrets live encrypted outside workflow definitions.

---

## 5. Compatibility & Versioning Rules

- Node `(type, version)` pairs are immutable once released. Breaking changes to ports or config schema MUST introduce a new integer `version` (`2`, `3`, ...).
- Deprecated versions set `deprecation: { deprecated: true, sinceVersion?, replacedBy?, reason? }` and remain retrievable by exact version so historical `WorkflowVersion` snapshots stay valid.
- `compatibility.minSchemaVersion` declares the minimum canonical workflow schema version supported by the node.

---

## 6. Runtime Contract (Phase 4 Integration Boundary)

`NodeRuntimeDefinition<TConfig, TOutput, TInput, TTrigger>` defines:
- `manifest`
- `validateConfig?(config)`
- `isIdempotent?(config)`
- `execute(config, ctx: NodeExecutionContext)`
- `simulate(config, ctx: NodeSimulationContext)`

`NodeExecutionContext` carries execution/workflow/workspace IDs, typed `trigger` and `upstreamOutputs`, scoped `credentials: CredentialResolver`, redacted `logger: NodeLogger`, `limits: NodeExecutionLimits`, `metadata: NodeExecutionMetadata` (correlation ID, retry & timeout metadata), `signal: AbortSignal`, and `isSimulation: false`.

`NodeRuntimeRegistry` stores server-side handlers separately and exposes only `getManifestRegistry()` for safe metadata consumption.
