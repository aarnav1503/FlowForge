# 03 — Canonical Workflow Schema (`v1.0`)

> Status: **Phase 0 Proposal (Pending Approval)**  
> Target package: `packages/workflow-schema`  
> Validation library: **Zod** (see [ADR-0002](../decisions/ADR-0002-validation-and-schema-strategy.md))

The canonical workflow graph schema is shared by the **visual editor**, **validator**, **simulator**, **execution worker**, **version diff**, and **AI proposal/repair system**.

## 1. Design Decision: Display Metadata vs Graph Definition

`Workflow.name` and `Workflow.description` are stored in relational columns (and copied into `WorkflowVersion` snapshot columns when saved). The canonical graph JSON (`draftGraph` / `WorkflowVersion.graphJson`) contains **only executable/visual graph structure and execution settings** so relational metadata and JSONB cannot drift apart.

## 2. Canonical Graph Structure (`schemaVersion: "1.0"`)

```typescript
interface WorkflowDefinitionV1 {
  schemaVersion: "1.0";
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  settings?: WorkflowSettings;
  viewport?: { x: number; y: number; zoom: number }; // Optional UI-only; ignored by engine & semantic diff
}

interface WorkflowNode {
  id: string;                 // Unique within workflow; pattern: ^[a-z][a-z0-9_]{1,63}$
  type: string;               // Registered node type ID, e.g. "http_request"
  version: number;            // Node definition version integer >= 1
  label?: string;             // Optional user-facing label on canvas (max 80 chars)
  description?: string;       // Optional note (max 500 chars)
  position: {
    x: number;                // Finite number within [-50000, 50000]
    y: number;                // Finite number within [-50000, 50000]
  };
  disabled?: boolean;         // Optional (default false). Rejected or skipped per rule in §5
  config: Record<string, unknown>; // Validated against NodeDefinition[type@version].configSchema
  retryPolicy?: NodeRetryPolicy;   // Optional override bounded by node's allowed policy
  timeoutMs?: number;              // Optional override bounded by global max
  credentialRefs?: Record<string, string>; // Slot -> Credential UUID (NEVER raw secret values)
}

interface NodeRetryPolicy {
  maxAttempts: number;        // 1..5 (1 = no retries)
  backoffMs: number;          // 100..60000 initial delay
  backoffStrategy: "fixed" | "exponential";
  allowUnsafeRetry?: boolean; // Required explicitly to retry non-idempotent operations
}

interface WorkflowEdge {
  id: string;                 // Unique within workflow; pattern: ^[a-zA-Z0-9_-]{1,64}$
  source: string;             // Must reference an existing WorkflowNode.id
  sourceHandle: string;       // Must match a declared output port ID on source node
  target: string;             // Must reference an existing WorkflowNode.id
  targetHandle: string;       // Must match a declared input port ID on target node
  label?: string;             // Optional edge label (max 64 chars)
}

interface WorkflowSettings {
  maxExecutionMs?: number;    // Default 300000 (5m), max 1800000 (30m), excludes WAITING delay
  timezone?: string;          // Reserved for future schedule triggers; IANA string, default "UTC"
  joinPolicy?: "ALL_ACTIVE" | "ANY_ACTIVE"; // Default "ANY_ACTIVE" (see §6)
  redactOutputs?: boolean;    // Extra masking for sensitive node outputs in logs/UI
}
```

### Canonical Example

```json
{
  "schemaVersion": "1.0",
  "nodes": [
    {
      "id": "trigger_1",
      "type": "webhook_trigger",
      "version": 1,
      "label": "Order Received",
      "position": { "x": 100, "y": 180 },
      "config": {
        "authMode": "hmac_sha256",
        "expectedMethod": "POST"
      }
    },
    {
      "id": "check_total",
      "type": "condition",
      "version": 1,
      "label": "Total > 5000",
      "position": { "x": 380, "y": 180 },
      "config": {
        "mode": "rules",
        "combinator": "and",
        "rules": [
          {
            "left": "{{trigger.body.total}}",
            "operator": "gt",
            "right": 5000
          }
        ]
      }
    },
    {
      "id": "notify_review",
      "type": "http_request",
      "version": 1,
      "label": "Notify Review Service",
      "position": { "x": 680, "y": 100 },
      "config": {
        "method": "POST",
        "url": "https://review.example.com/api/orders",
        "headers": {
          "Content-Type": "application/json"
        },
        "bodyType": "json",
        "body": {
          "orderId": "{{trigger.body.orderId}}",
          "total": "{{trigger.body.total}}"
        }
      },
      "credentialRefs": {
        "auth": "7f3f2c1b-9a82-4e7f-b680-39f162c6f91a"
      },
      "retryPolicy": {
        "maxAttempts": 1,
        "backoffMs": 1000,
        "backoffStrategy": "fixed",
        "allowUnsafeRetry": false
      }
    },
    {
      "id": "log_auto_approved",
      "type": "log",
      "version": 1,
      "label": "Auto-Approved",
      "position": { "x": 680, "y": 260 },
      "config": {
        "level": "info",
        "message": "Order {{trigger.body.orderId}} auto-approved",
        "data": {
          "total": "{{trigger.body.total}}"
        }
      }
    }
  ],
  "edges": [
    {
      "id": "e_trigger_check",
      "source": "trigger_1",
      "sourceHandle": "output",
      "target": "check_total",
      "targetHandle": "input"
    },
    {
      "id": "e_check_true",
      "source": "check_total",
      "sourceHandle": "true",
      "target": "notify_review",
      "targetHandle": "input"
    },
    {
      "id": "e_check_false",
      "source": "check_total",
      "sourceHandle": "false",
      "target": "log_auto_approved",
      "targetHandle": "input"
    }
  ],
  "settings": {
    "maxExecutionMs": 300000,
    "joinPolicy": "ANY_ACTIVE"
  }
}
```

## 3. Baseline Structural Limits (Configurable)

| Limit | Default | Rationale |
|---|---|---|
| Max `graphJson` serialized size | `512 KB` | Prevent DB/API abuse |
| Max nodes per workflow | `100` | Keep canvas & DAG validation snappy |
| Max edges per workflow | `200` | Prevent pathological fan-out graphs |
| Max triggers per workflow (executable) | `1` | Deterministic v1 execution entry point |
| Max node `config` size | `64 KB` | Bound payload size |
| Max single node output persisted | `64 KB` | Prevent `NodeExecution` bloat |
| Max execution steps per run | `200` | Defense-in-depth cap |
| Max expression nesting / string length | `1024 chars` | Prevent parser abuse |

## 4. Safe Expression & Template Syntax (Zero-`eval`)

To satisfy both `condition`/`set_data` flexibility and the strict no-code-execution rule (`PLAN.md` §12):

### 4.1 Template Interpolation

String fields that opt in to templating (`allowTemplate: true`) support `{{ ... }}` placeholders parsed by a small deterministic tokenizer/resolver (**no `eval`, no `new Function`, no `vm`**):

- Allowed roots:
  - `trigger` — trigger output payload (`trigger.body.total`, `trigger.headers["x-order-id"]`, `trigger.query.env`)
  - `nodes.<nodeId>.output` — output of an **upstream** node (`nodes.http_1.output.body.id`)
  - `execution.id`, `execution.startedAt`, `execution.mode` (`"live"` | `"simulation"`)
- **Explicitly disallowed roots:** `process`, `env`, `globalThis`, `credentials`, `secrets`, prototype keys (`__proto__`, `constructor`, `prototype`).
- **Type preservation:**
  - If an entire value is a single expression (e.g., `"{{trigger.body.total}}"`), return the **original typed value** (number, boolean, object, array, null).
  - If embedded inside surrounding text (e.g., `"Order {{trigger.body.id}} failed"`), coerce safely to string (`null`/`undefined` -> `""`, objects -> JSON string).
- Missing paths resolve to `undefined` (or emit validation/runtime warnings when referenced node is not an ancestor!).

### 4.2 Condition Comparison Operators

`condition` nodes use a structured rule tree (no arbitrary JS expressions):

- Combinators: `and`, `or` (max nesting depth `4`).
- Leaf operators:
  - Equality: `eq`, `neq` (strict or documented type coercion option)
  - Numeric/Comparable: `gt`, `gte`, `lt`, `lte`
  - Strings: `contains`, `not_contains`, `starts_with`, `ends_with`, `matches_regex` (safe bounded regex / RE2-compatible check to prevent ReDoS)
  - Collections/Existence: `in`, `not_in`, `exists`, `not_exists`, `is_empty`, `is_not_empty`
  - Type checks: `is_true`, `is_false`

## 5. Validation Levels & Error Codes

Validation runs in two modes:
- **`draft`**: Allows incomplete graphs (e.g., 0 triggers, missing required URL during editing) as warnings where appropriate, while still enforcing structural integrity (unique IDs, valid JSON shape, known node types or explicit unknown flag).
- **`execute` / `publish` / `simulate`**: Enforces **zero errors** (warnings allowed).

### Canonical Validation Issue Format

```typescript
interface ValidationIssue {
  severity: "error" | "warning";
  code: string;        // Machine-readable code below
  message: string;     // Human-readable message
  nodeId?: string;
  edgeId?: string;
  fieldPath?: string;  // e.g. "config.url"
}
```

### Standard Validation Codes

| Code | Default Severity (`draft` / `execute`) | Meaning |
|---|---|---|
| `SCHEMA_VERSION_UNSUPPORTED` | error / error | Unknown `schemaVersion` |
| `GRAPH_LIMIT_EXCEEDED` | error / error | Exceeds max nodes, edges, or payload size |
| `DUPLICATE_NODE_ID` | error / error | Two nodes share the same `id` |
| `DUPLICATE_EDGE_ID` | error / error | Two edges share the same `id` |
| `DUPLICATE_EDGE_CONNECTION` | error / error | Exact same `(source, sourceHandle, target, targetHandle)` edge repeated |
| `UNKNOWN_NODE_TYPE` | error / error | `(type, version)` not in Node Registry |
| `EDGE_MISSING_NODE` | error / error | Edge `source` or `target` does not exist |
| `EDGE_INVALID_PORT` | error / error | Handle not declared on node's `inputs` or `outputs` |
| `EDGE_SELF_LOOP` | error / error | `source === target` |
| `GRAPH_CYCLE_DETECTED` | error / error | Graph is not a DAG |
| `TRIGGER_MISSING` | warning / error | Zero trigger nodes in graph |
| `MULTIPLE_TRIGGERS` | warning / error | More than 1 trigger node in v1 |
| `NODE_UNREACHABLE` | warning / warning | Node cannot be reached from trigger (skipped at runtime) |
| `NODE_CONFIG_INVALID` | error / error (or warning in `draft` for empty required fields) | Failed node `configSchema` |
| `NODE_CREDENTIAL_REQUIRED` | warning / error | Node requires a credential slot that is unset |
| `NODE_CREDENTIAL_NOT_FOUND` | error / error | Referenced `credentialId` does not exist in workspace |
| `EXPRESSION_INVALID_SYNTAX` | error / error | Malformed `{{ ... }}` expression |
| `EXPRESSION_UNKNOWN_NODE_REF` | error / error | References `nodes.<id>` that does not exist or is not an upstream ancestor |
| `EXPRESSION_FORBIDDEN_KEY` | error / error | Attempts to access `__proto__`, `constructor`, `credentials`, `env`, etc. |
| `HTTP_SSRF_STATIC_TARGET` | error / error | Static URL resolves to localhost/private/metadata host |
| `RETRY_UNSAFE_NON_IDEMPOTENT` | warning / warning | Non-idempotent HTTP method configured with `maxAttempts > 1` and `allowUnsafeRetry: true` |

## 6. Deterministic DAG Execution & Branching Semantics

1. Only nodes **reachable** from the single trigger node participate in execution.
2. When a `condition` node completes:
   - It activates **exactly one** output handle (`"true"` or `"false"`).
   - Outgoing edges from the inactive handle are marked `INACTIVE`.
3. **Propagation & Join Rule** for downstream node `N` with incoming edges `E_in`:
   - Wait until every upstream edge in `E_in` is resolved (`ACTIVE` with upstream `SUCCEEDED`, or `INACTIVE` because upstream was `SKIPPED` or chose the other branch).
   - If **all** incoming edges are `INACTIVE` -> mark `N` as `SKIPPED` and mark all outgoing edges of `N` as `INACTIVE`.
   - If **at least one** incoming edge is `ACTIVE`:
     - Under default `joinPolicy: "ANY_ACTIVE"` -> `N` executes with only active upstream outputs in context.
     - Under `joinPolicy: "ALL_ACTIVE"` -> `N` executes only if **all** incoming edges are `ACTIVE`, otherwise `SKIPPED`.
   - If any upstream node on an **active** path `FAILED` -> downstream nodes dependent on it are not executed (marked `SKIPPED` with reason `UPSTREAM_FAILED`).
4. **Disabled nodes (`disabled: true`):** Treated as `SKIPPED` and their outgoing edges become `INACTIVE` (unless user wants explicit pass-through later — documented as Phase 0 default).

## 7. Semantic Diff Format (Version Comparison)

Version comparison ignores `viewport` and `position` unless `includeLayout: true` is requested:

```typescript
interface WorkflowDiff {
  fromVersionId: string;
  toVersionId: string;
  addedNodes: WorkflowNode[];
  removedNodes: WorkflowNode[];
  modifiedNodes: Array<{
    nodeId: string;
    changedFields: string[]; // e.g. ["config.url", "label", "retryPolicy"]
    before: WorkflowNode;
    after: WorkflowNode;
  }>;
  addedEdges: WorkflowEdge[];
  removedEdges: WorkflowEdge[];
  modifiedEdges: Array<{
    edgeId: string;
    before: WorkflowEdge;
    after: WorkflowEdge;
  }>;
  settingsChanged: boolean;
}
```

## 8. AI Proposal & Structured Repair Patch Schema

AI **never** mutates a workflow directly. Both workflow generation and failure repair produce structured proposals validated against this schema:

```typescript
interface AIWorkflowProposalPayload {
  kind: "generate_workflow";
  proposedGraph: WorkflowDefinitionV1;
  explanation: string;
  assumptions: string[];
  unresolvedFields: Array<{
    nodeId: string;
    fieldPath: string;
    reason: string;
  }>;
}

type WorkflowPatchOp =
  | { op: "add_node"; node: WorkflowNode }
  | { op: "remove_node"; nodeId: string }
  | { op: "update_node_config"; nodeId: string; configPatch: Record<string, unknown> }
  | { op: "update_node_retry"; nodeId: string; retryPolicy: NodeRetryPolicy }
  | { op: "update_node_timeout"; nodeId: string; timeoutMs: number }
  | { op: "add_edge"; edge: WorkflowEdge }
  | { op: "remove_edge"; edgeId: string };

interface AIRepairProposalPayload {
  kind: "repair_workflow";
  sourceExecutionId: string;
  baseVersionId: string;
  diagnosis: {
    probableCause: string;
    evidence: string[];
    confidence: "low" | "medium" | "high";
    potentialImpact: string;
    requiresHumanApproval: true; // Always true in v1
  };
  patch: WorkflowPatchOp[];
  resultingGraph?: WorkflowDefinitionV1; // Computed deterministically by backend, NOT trusted from LLM
  diff?: WorkflowDiff;                   // Computed deterministically by backend
}
```
