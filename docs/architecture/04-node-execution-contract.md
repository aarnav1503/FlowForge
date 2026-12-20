# 04 — Node Definition & Execution Contract

> Status: **Phase 0 Proposal (Pending Approval)**  
> Target package: `packages/node-sdk`  
> Dual entry points: `@flowforge/node-sdk/manifest` (browser-safe) & `@flowforge/node-sdk/runtime` (server-only)

Every node in FlowForge implements a single documented contract so new nodes can be added to the registry without modifying the execution engine.

## 1. `NodeDefinition` Contract

### 1.1 Browser-Safe Manifest (`@flowforge/node-sdk/manifest`)

```typescript
export type NodeCategory = "trigger" | "data" | "logic" | "network" | "flow" | "utility";

export type SideEffectClass =
  | "none"            // Pure transformation (e.g. set_data, condition)
  | "internal_log"    // Writes execution logs only (e.g. log)
  | "wait"            // Suspends execution (e.g. delay)
  | "external_read"   // Outbound read-only call (e.g. HTTP GET/HEAD)
  | "external_write"; // Outbound state-changing call (e.g. HTTP POST/PUT/PATCH/DELETE)

export interface NodePortDefinition {
  id: string;                 // e.g. "input", "output", "true", "false"
  label: string;
  multiple?: boolean;         // Can accept/emit multiple edges (default true for output, true for input)
  required?: boolean;         // Informational for UI
}

export interface NodeCredentialSlot {
  slot: string;               // e.g. "auth"
  label: string;
  allowedTypes: CredentialType[]; // e.g. ["bearer_token", "api_key", "basic_auth"]
  required: boolean;
}

export interface NodeManifest<TConfig = unknown> {
  type: string;               // Stable snake_case identifier, e.g. "http_request"
  version: number;            // Integer >= 1
  displayName: string;
  description: string;
  category: NodeCategory;
  icon: string;               // Logical icon key mapped in apps/web
  isTrigger: boolean;
  inputs: NodePortDefinition[];
  outputs: NodePortDefinition[];
  configSchema: ZodType<TConfig>;
  credentialSlots?: NodeCredentialSlot[];
  defaultConfig: TConfig;
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  defaultRetryPolicy: {
    maxAttempts: number;
    backoffMs: number;
    backoffStrategy: "fixed" | "exponential";
  };
  sideEffectClass: SideEffectClass | ((config: TConfig) => SideEffectClass);
  simulationPolicy: "passthrough" | "execute_pure" | "mock_required" | "fast_forward";
  docsUrl?: string;
}
```

### 1.2 Runtime Adapter (`@flowforge/node-sdk/runtime`)

```typescript
export interface NodeRuntimeDefinition<TConfig = unknown, TOutput = unknown> {
  manifest: NodeManifest<TConfig>;

  /** Extra semantic validation beyond Zod configSchema (e.g. URL/SSRF static checks, expression refs). */
  validateConfig?: (
    config: TConfig,
    ctx: NodeValidationContext
  ) => ValidationIssue[];

  /** Real execution handler (runs only inside apps/worker). */
  execute: (
    config: TConfig,
    ctx: NodeExecutionContext
  ) => Promise<NodeExecutionResult<TOutput>>;

  /** Safe simulation handler (runs without network side effects or real credentials). */
  simulate: (
    config: TConfig,
    ctx: NodeSimulationContext
  ) => Promise<NodeExecutionResult<TOutput>>;

  /** Optional helper to determine idempotency dynamically (e.g. HTTP method). */
  isIdempotent?: (config: TConfig) => boolean;
}
```

## 2. `NodeExecutionContext` Contract

```typescript
export interface NodeExecutionContext {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  workspaceId: string;
  nodeId: string;
  attempt: number;                  // 1-indexed
  isSimulation: false;

  /** Trigger payload that started this run. */
  trigger: TriggerPayload;

  /** Outputs of upstream nodes on active paths, keyed by nodeId. */
  upstreamOutputs: Readonly<Record<string, unknown>>;

  /** Resolve a credential ONLY if declared in this node's credentialRefs. Never logged or exposed to templates. */
  credentials: {
    get: (slot: string) => Promise<DecryptedCredential | null>;
  };

  /** Expression evaluator bound to this context (strictly no credentials/env access). */
  evaluateTemplate: <T = unknown>(input: T) => T;

  /** Cooperative cancellation & per-node timeout abort signal. */
  signal: AbortSignal;

  /** Structured logger that automatically runs secret redaction before persistence. */
  logger: {
    debug: (message: string, meta?: Record<string, unknown>) => void;
    info: (message: string, meta?: Record<string, unknown>) => void;
    warn: (message: string, meta?: Record<string, unknown>) => void;
    error: (message: string, meta?: Record<string, unknown>) => void;
  };

  /** Runtime resource limits enforced on the node. */
  limits: {
    maxResponseBytes: number;       // Default 5 MB
    maxOutputBytes: number;         // Default 64 KB persisted
    maxRedirects: number;           // Default 5
    maxDelayMs: number;             // Default 24 hours
    allowPrivateNetwork: boolean;   // Always false in standard mode
  };
}
```

### `NodeExecutionResult`

```typescript
export type NodeExecutionResult<TOutput = unknown> =
  | {
      status: "succeeded";
      output: TOutput;
      activeOutputHandles?: string[]; // Default: all declared outputs (Condition returns ["true"] or ["false"])
      metadata?: Record<string, unknown>;
    }
  | {
      status: "waiting";
      resumeAfterMs: number;          // Used by Delay node to schedule BullMQ delayed job
      resumeState?: Record<string, unknown>;
      output?: TOutput;
    };
```

### Standard `NodeExecutionError`

Adapters throw `NodeExecutionError` with a stable, sanitized error code:

```typescript
export class NodeExecutionError extends Error {
  constructor(
    public readonly code: string,          // e.g. "HTTP_TIMEOUT", "SSRF_BLOCKED", "EXPRESSION_ERROR"
    message: string,                       // Safe, user-facing, redacted message
    public readonly options: {
      retryable: boolean;
      category: "config" | "network" | "timeout" | "security" | "validation" | "cancelled" | "internal";
      details?: Record<string, unknown>;   // Redacted diagnostic metadata
      cause?: unknown;                     // Kept server-side only, never serialized to client/AI
    }
  ) {
    super(message);
  }
}
```

### `NodeSimulationContext`

Same structure as `NodeExecutionContext`, except:
- `isSimulation: true`
- `credentials.get()` **always throws or returns `null`** (never decrypts production secrets in v1)
- `httpFixtures: SimulationHttpFixture[]` provided for `http_request` simulation
- `warnings: SimulationWarning[]` collector so nodes can emit side-effect / unmocked-call warnings

## 3. Initial Node Catalogue (7 Core Nodes)

| # | `type` (v1) | Category | Ports (`in` -> `out`) | Side-Effect Class | Simulation Policy | Idempotent / Retry Default | Timeout Default |
|---|---|---|---|---|---|---|---|
| 1 | `manual_trigger` | trigger | `[]` -> `["output"]` | `none` | `passthrough` | Yes / `maxAttempts: 1` | `5s` |
| 2 | `webhook_trigger` | trigger | `[]` -> `["output"]` | `none` | `passthrough` | Yes / `maxAttempts: 1` | `5s` |
| 3 | `set_data` | data | `["input"]` -> `["output"]` | `none` | `execute_pure` | Yes / `maxAttempts: 1` | `5s` |
| 4 | `condition` | logic | `["input"]` -> `["true", "false"]` | `none` | `execute_pure` | Yes / `maxAttempts: 1` | `5s` |
| 5 | `http_request` | network | `["input"]` -> `["output"]` | `GET/HEAD/OPTIONS`: `external_read`; others: `external_write` | `mock_required` | Read: Yes (`maxAttempts: 3`, exp backoff); Write: **No** (`maxAttempts: 1`) | `30s` (max `120s`) |
| 6 | `delay` | flow | `["input"]` -> `["output"]` | `wait` | `fast_forward` | Yes / `maxAttempts: 1` | `5s` (schedule only; wait up to `24h`) |
| 7 | `log` | utility | `["input"]` -> `["output"]` | `internal_log` | `execute_pure` | Yes / `maxAttempts: 1` | `5s` |

### Detailed Node Specifications

#### 3.1 `manual_trigger` (v1)
- **Config:** `{ samplePayload?: Record<string, unknown> }` (optional default fixture for UI convenience).
- **Output:** `{ triggeredAt: ISO8601, source: "manual", body: Record<string, unknown> }`.
- **Simulation:** Uses user-supplied simulation `triggerInput`, falling back to `samplePayload` or `{}`.

#### 3.2 `webhook_trigger` (v1)
- **Config:**
  - `expectedMethod`: `"POST" | "PUT" | "GET"` (default `"POST"`)
  - `authMode`: `"hmac_sha256" | "header_token" | "url_secret"` (default `"hmac_sha256"`)
  - `signatureHeader`?: string (e.g. `"x-flowforge-signature"`, default)
  - `idempotencyHeader`?: string (default `"idempotency-key"`)
  - `dedupWindowSeconds`: number (default `86400`, range `60..604800`)
- **Output:** `{ receivedAt, method, path, headers (redacted of auth/cookie/secret headers), query, body }`.
- **Note:** Signing secret itself is **NOT** stored in `node.config` — it lives encrypted on `WebhookEndpoint` / `Credential`.

#### 3.3 `set_data` (v1)
- **Config:**
  - `mode`: `"replace" | "merge"` (default `"replace"`)
  - `fields`: `Array<{ key: string; value: unknown }>` (dot-path keys disallowed from `__proto__`, `constructor`, `prototype`; template expressions allowed in values)
- **Output:** Constructed JSON object (respecting `maxOutputBytes`).
- **Simulation:** Identical pure execution (`execute_pure`).

#### 3.4 `condition` (v1)
- **Config:**
  - `combinator`: `"and" | "or"`
  - `rules`: recursive array of leaf rules (`{ left, operator, right? }`) or nested groups (max depth `4`, max rules `25`).
- **Execution:** Evaluates rules strictly via safe AST evaluator (no `eval`). Returns `activeOutputHandles: ["true"]` or `["false"]` and output `{ result: boolean, matchedBranch: "true" | "false", ruleResults: [...] }`.
- **Simulation:** Identical pure evaluation; simulation report records which branch was taken and which was skipped.

#### 3.5 `http_request` (v1)
- **Config:**
  - `method`: `"GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"`
  - `url`: string (supports templates; validated to `http://` or `https://` only)
  - `headers`: `Record<string, string>` (max 50 headers; forbidden hop-by-hop headers stripped)
  - `queryParams`: `Record<string, string>`
  - `bodyType`: `"none" | "json" | "text" | "form"`
  - `body`: unknown
  - `failOnHttpError`: boolean (default `true` for 4xx/5xx -> throws `HTTP_ERROR_STATUS`)
  - `followRedirects`: boolean (default `true`, max `5`, each hop SSRF-revalidated)
- **Credential slot:** Optional `auth` (`bearer_token | api_key | basic_auth`). Injected server-side immediately before request; never echoed into `output` or logs.
- **Output:** `{ status: number, statusText: string, headers: Record<string, string> (sanitized), body: unknown (JSON parsed if JSON, else truncated text), durationMs: number, byteLength: number }`.
- **Retry Safety:**
  - Retryable errors (only when `maxAttempts > 1` AND idempotent or `allowUnsafeRetry: true`): `HTTP_TIMEOUT`, network reset, HTTP `429`, `502`, `503`, `504`.
  - Non-retryable errors: `SSRF_BLOCKED`, `INVALID_URL`, `HTTP_4XX` (except `429`), `RESPONSE_TOO_LARGE`, `CANCELLED`.
- **Simulation:** Matches request against user-provided `httpFixtures` (by `nodeId` first, then `method + url` match). If no fixture matches: emits warning `SIM_UNMOCKED_HTTP_REQUEST` and returns a synthetic `{ simulated: true, status: 200, body: null }` placeholder (or fails if user picks strict simulation mode).

#### 3.6 `delay` (v1)
- **Config:**
  - `duration`: number (> 0)
  - `unit`: `"ms" | "seconds" | "minutes" | "hours"`
  - Resolved duration must satisfy `100ms <= totalMs <= 86400000ms (24h)`.
- **Execution:** Returns `{ status: "waiting", resumeAfterMs: totalMs, output: { delayedMs, scheduledResumeAt } }`. Worker persists `WAITING` state and enqueues a BullMQ delayed job instead of sleeping in-memory.
- **Simulation:** Fast-forwards immediately (`status: "succeeded"`), records `{ simulated: true, skippedDelayMs: totalMs }`, emits info warning.

#### 3.7 `log` (v1)
- **Config:**
  - `level`: `"debug" | "info" | "warn" | "error"` (default `"info"`)
  - `message`: string (template-enabled, max 1000 chars)
  - `data`?: `Record<string, unknown>` (template-enabled)
- **Execution:** Emits redacted structured entry to `ExecutionLog` via `ctx.logger`, outputs `{ logged: true, level, message, data }`.
- **Simulation:** Executes purely into the simulation report log buffer (does not pollute live `ExecutionLog`).

## 4. Extensibility Rules (Adding Node #8+ Later)

Adding a new node requires only:
1. Defining its `NodeManifest` in `packages/node-sdk/src/manifests/<name>.ts`.
2. Implementing its `NodeRuntimeDefinition` (`execute` + `simulate`) in `packages/node-sdk/src/runtime/<name>.ts`.
3. Registering it in the Node Registry (versioned by `(type, version)`).
4. Adding unit tests covering valid/invalid configs, execution, simulation, and redaction.

No modifications to the DAG engine, queue consumer, or API validation controllers are required.
