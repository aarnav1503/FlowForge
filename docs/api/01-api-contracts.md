# 01 — API Contracts & Conventions (`/api/v1`)

> Status: **Phase 2 Updated (Auth, Workspaces, Workflows & Immutable Versions implemented)**  
> Base path: `/api/v1` (canonical local port: **`3001`**, configurable via `API_PORT`)  
> Format: `application/json` (UTF-8)  
> Documentation: OpenAPI / Swagger available in non-production at `GET /api/docs`

## 1. Global Conventions

### 1.1 Authentication & Workspace Context
- Browser clients use `HttpOnly; SameSite=Lax; Secure (prod)` cookies carrying short-lived JWT access token (`15m`) and opaque refresh token (`7d`).
- API clients may also send `Authorization: Bearer <accessToken>`.
- Workspace resolution: defaults to user's personal workspace; optional `X-Workspace-Id: <uuid>` header is validated server-side against `workspace_members`.
- CSRF protection: Origin/Referer check + `SameSite=Lax` cookies (double-submit CSRF token optional if cross-origin SPA is deployed later).

### 1.2 Correlation & Request Tracing
- Every response includes `X-Correlation-Id` (echoed if client provides valid UUID, else server-generated).
- All logs and `WorkflowExecution.correlation_id` inherit this value.

### 1.3 Standard Success Envelope
Single resource endpoints return the resource object directly (or `{ data, meta }`? To keep REST ergonomic and predictable across all endpoints, **list endpoints** use `{ items, pageInfo }` and **single-resource endpoints** return the typed resource object directly with appropriate HTTP status code).

#### Cursor Pagination (Executions, Logs, Workflows, Proposals)
Query params:
- `limit`: integer `1..100` (default `25`)
- `cursor`: opaque base64 cursor returned by previous page

Response shape:
```json
{
  "items": [ ... ],
  "pageInfo": {
    "nextCursor": "eyJpZCI6Ij...",
    "hasMore": true
  }
}
```

### 1.4 Standard Error Envelope (RFC 9457-inspired)
```json
{
  "error": {
    "code": "WORKFLOW_VALIDATION_FAILED",
    "message": "Workflow cannot be executed due to validation errors.",
    "correlationId": "c8b2f8e4-5c4d-4d6e-91c2-5b8d0f21f9aa",
    "details": [
      {
        "severity": "error",
        "code": "EDGE_INVALID_PORT",
        "message": "Node 'check_1' does not have output handle 'maybe'.",
        "nodeId": "check_1",
        "edgeId": "e_1"
      }
    ]
  }
}
```

| HTTP Status | Standard Codes |
|---|---|
| `400` | `BAD_REQUEST`, `VALIDATION_ERROR`, `WORKFLOW_VALIDATION_FAILED`, `INVALID_SCHEMA_VERSION` |
| `401` | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS`, `WEBHOOK_SIGNATURE_INVALID` |
| `403` | `FORBIDDEN`, `WORKSPACE_ACCESS_DENIED` |
| `404` | `NOT_FOUND`, `WORKFLOW_NOT_FOUND`, `VERSION_NOT_FOUND`, `EXECUTION_NOT_FOUND`, `CREDENTIAL_NOT_FOUND` |
| `409` | `CONFLICT`, `DRAFT_REVISION_CONFLICT`, `INVALID_STATE_TRANSITION`, `CREDENTIAL_IN_USE`, `DUPLICATE_EMAIL` |
| `413` | `PAYLOAD_TOO_LARGE` |
| `422` | `UNPROCESSABLE_ENTITY`, `AI_PROPOSAL_INVALID` |
| `429` | `RATE_LIMITED` |
| `503` | `QUEUE_UNAVAILABLE`, `AI_PROVIDER_UNAVAILABLE`, `SERVICE_NOT_READY` |

### 1.5 Optimistic Concurrency
`PATCH /api/v1/workflows/:id` requires `expectedRevision` matching `Workflow.draftRevision`. On mismatch, API returns `409 DRAFT_REVISION_CONFLICT` with current server revision so autosave never silently overwrites newer edits.

## 2. Reconciled v1 Endpoint Catalog

Legend: **[PLAN]** = explicitly listed in `PLAN.md` §14; **[ADDED]** = added in Phase 0 to cover features required by `PLAN.md` §3, §10–§13.

### 2.1 Auth & Health
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | GET | `/health/live` | Public | Process liveness probe |
| [ADDED] | GET | `/health/ready` | Public | Readiness probe (PostgreSQL + Redis checks) |
| [PLAN] | POST | `/auth/register` | Public | Register user + create personal workspace |
| [PLAN] | POST | `/auth/login` | Public | Authenticate & issue access/refresh tokens |
| [ADDED] | POST | `/auth/refresh` | Refresh cookie/token | Rotate refresh token & issue new access token |
| [ADDED] | POST | `/auth/logout` | User | Revoke refresh session & clear cookies |
| [PLAN] | GET | `/auth/me` | User | Current user profile & workspaces |

### 2.2 Node Registry Catalog *(Implemented in Phase 3)*
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | GET | `/nodes` | User | List browser-safe `SerializableNodeManifest` items (`?category=<cat>&includeDeprecated=<bool>`) -> `{ items, total }` |
| [ADDED] | GET | `/nodes/:type` | User | Supported versions and manifests for a node type -> `{ type, versions, latestVersion, manifests }` |
| [ADDED] | GET | `/nodes/:type/:version` | User | Exact browser-safe `SerializableNodeManifest` for `(type, version)` (`404 NODE_TYPE_NOT_FOUND` / `NODE_VERSION_UNSUPPORTED`) |
| [ADDED] | POST | `/nodes/validate` | User | Validate `{ type, version, config, connection? }` against central `NodeRegistry` -> `{ valid, type, version, normalizedConfig?, errors, warnings, connectionValid? }` |

### 2.3 Workflows & Versions
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [PLAN] | GET | `/workflows` | User | List workflows (filter by `status`, `search`, paginated) |
| [PLAN] | POST | `/workflows` | User | Create workflow (`name`, `description?`, optional initial `graph`) |
| [PLAN] | GET | `/workflows/:id` | User | Get workflow details + `draftGraph` + `draftRevision` + `activeVersionId` |
| [PLAN] | PATCH | `/workflows/:id` | User | Update `name`, `description`, `draftGraph` (requires `expectedRevision`) |
| [PLAN] | DELETE | `/workflows/:id` | User | Soft-delete workflow (`204 No Content`) |
| [ADDED] | POST | `/workflows/:id/duplicate` | User | Clone workflow as new draft (strips webhook tokens/secrets) |
| [ADDED] | POST | `/workflows/:id/activate` | User | Validate `draftGraph` (or `versionId`), publish as `activeVersionId`, sync webhook endpoints |
| [ADDED] | POST | `/workflows/:id/pause` | User | Pause workflow (`status = PAUSED`; webhooks reject with `503`/`409`) |
| [PLAN] | POST | `/workflows/validate` | User | Validate supplied workflow graph (`{ graph, mode?: "draft" | "execute" }`) without persisting changes |
| [PLAN] | GET | `/workflows/:id/versions` | User | List immutable versions (newest first) |
| [PLAN] | POST | `/workflows/:id/versions` | User | Snapshot current draft into immutable `WorkflowVersion` (`label?`, `changeDescription?`) |
| [ADDED] | GET | `/workflows/:id/versions/compare` | User | Semantic diff (`?from=<uuid>&to=<uuid>&includeLayout=false`) |
| [ADDED] | GET | `/workflows/:id/versions/:versionId` | User | Get full immutable version snapshot |
| [ADDED] | POST | `/workflows/:id/versions/:versionId/restore` | User | Create a **new** version copied from `:versionId` and update `draftGraph` |

### 2.4 Simulations & Executions
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [PLAN] | POST | `/workflows/:id/simulate` | User | Run isolated simulation (`triggerInput`, `httpFixtures`, optional `versionId`, `strictMocking?`) |
| [ADDED] | GET | `/workflows/:id/simulations` | User | List simulation runs for workflow |
| [ADDED] | GET | `/simulations/:simulationId` | User | Get full simulation report |
| [PLAN] | POST | `/workflows/:id/execute` | User | Atomically auto-snapshot (`AUTO_SNAPSHOT_ON_EXECUTE`) & enqueue live execution (`triggerInput?`, `triggerType?`, `idempotencyKey?`) -> `202 Accepted` |
| [ADDED] | GET | `/workflows/:id/executions` | User | List executions for workflow (filter by `status`, `triggerType`, cursor paginated) |
| [ADDED] | GET | `/executions` | User | List workspace executions (filter by `workflowId`, `status`, `triggerType`, cursor paginated) |
| [PLAN] | GET | `/executions/:id` | User | Execution details + ordered `nodeExecutions` + exact `progress` summary |
| [ADDED] | GET | `/executions/:id/events` | User | Ordered durable execution event timeline (`?afterSeq=<n>&eventType=<type>&nodeId=<id>&limit=<n>`) |
| [ADDED] | GET | `/executions/:id/progress` | User | Exact node counts (`totalNodes`, `completedNodes`, `failedNodes`, `skippedNodes`, `waitingNodes`, `runningNodes`, `pendingNodes`, `cancelledNodes`) |
| [ADDED] | GET | `/executions/:id/nodes/:nodeId` | User | All attempts for a single node inside an execution |
| [PLAN] | GET | `/executions/:id/logs` | User | Structured redacted logs (`?afterSeq=<n>&level=<lvl>&nodeId=<id>&limit=<n>`) |
| [ADDED] | GET | `/health/workers` | User | Authenticated worker heartbeat health snapshots (`HEALTHY` / `SHUTTING_DOWN` / `STALE`) |
| [ADDED] | POST | `/executions/:id/cancel` | User | Cancel queued/waiting execution (`CANCELLED`) or request cooperative abort on running execution (`409` on terminal) |

### 2.5 Credentials Vault
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | GET | `/credentials` | User | List credential metadata (**NEVER** returns secrets; returns `secretHint` only) |
| [ADDED] | POST | `/credentials` | User | Create encrypted credential (`name`, `type`, `secretPayload`) |
| [ADDED] | PATCH | `/credentials/:id` | User | Update name/description or rotate secret (`secretPayload` optional) |
| [ADDED] | DELETE | `/credentials/:id` | User | Soft-delete credential (blocks with `409 CREDENTIAL_IN_USE` unless `?force=true`) |

### 2.6 AI Assistant & Proposals
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [PLAN] | POST | `/ai/generate-workflow` | User | Generate structured, validated workflow proposal (`goal`, optional `clarifications`) |
| [PLAN] | POST | `/ai/analyse-failure` | User | Diagnose failed execution with sanitized context; optionally returns validated repair patch |
| [ADDED] | GET | `/ai/proposals` | User | List AI proposals (filter by `workflowId`, `status`, `kind`) |
| [ADDED] | GET | `/ai/proposals/:proposalId` | User | Get proposal, validation report, and computed diff |
| [ADDED] | POST | `/ai/proposals/:proposalId/approve` | User | Re-validate & apply (creates new workflow for generation, or new `WorkflowVersion` for repair) |
| [ADDED] | POST | `/ai/proposals/:proposalId/reject` | User | Mark proposal `REJECTED` (optional reason) |

### 2.7 Triggers & Webhooks *(Implemented in Phase 5)*
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | POST | `/workflows/:workflowId/triggers/webhook` | User (`EDITOR+`) | Create encrypted webhook trigger (returns `webhookSecret` **once** + `webhookUrl`) |
| [ADDED] | POST | `/workflows/:workflowId/triggers/schedule` | User (`EDITOR+`) | Create 5-field cron schedule trigger with explicit IANA timezone |
| [ADDED] | GET | `/workflows/:workflowId/triggers` | User (`VIEWER+`) | List workflow triggers (safe metadata only) |
| [ADDED] | GET | `/triggers/:id` | User (`VIEWER+`) | Retrieve trigger metadata |
| [ADDED] | PATCH | `/triggers/:id` | User (`EDITOR+`) | Update trigger config (recomputes `nextRunAt` on schedules) |
| [ADDED] | POST | `/triggers/:id/enable` | User (`EDITOR+`) | Enable trigger after re-validating workflow version |
| [ADDED] | POST | `/triggers/:id/disable` | User (`EDITOR+`) | Disable trigger immediately |
| [ADDED] | POST | `/triggers/:id/rotate-secret` | User (`EDITOR+`) | Rotate webhook secret (returns new `webhookSecret` **once**) |
| [ADDED] | DELETE | `/triggers/:id` | User (`EDITOR+`) | Soft-delete trigger preserving history |
| [ADDED] | GET | `/triggers/:id/deliveries` | User (`VIEWER+`) | Paginated redacted webhook delivery audit records |
| [PLAN] | POST / PUT | `/webhooks/:pathToken` | HMAC-SHA256 / Header token | Public webhook ingestion -> `202 Accepted` (`200 deduplicated: true` on duplicate delivery ID) |

### 2.8 Simulations *(Implemented in Phase 7 — Isolated from Production Execution)*
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | POST | `/workflows/:id/simulate` | User (`EDITOR+`) | Run deterministic simulation against pinned immutable `WorkflowVersion` -> `201 Created` |
| [ADDED] | GET | `/workflows/:id/simulations` | User (`VIEWER+`) | Paginated simulation history (`limit`, `cursor`, `status`) |
| [ADDED] | GET | `/simulations/:id` | User (`VIEWER+`) | Full simulation details, `traceEvents`, `warnings`, and ordered `nodeResults` |
| [ADDED] | GET | `/simulations/:id/nodes` | User (`VIEWER+`) | Ordered per-node simulation results |
| [ADDED] | POST | `/simulations/:id/cancel` | User (`EDITOR+`) | Cancel an active simulation (`409` if already terminal) |

### 2.9 AI Workflow Generation *(Implemented in Phase 8 — Stateless Draft Proposals Only)*
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | POST | `/ai/workflows/generate` | User (`EDITOR+`) | Generate & validate a non-persisted draft `AiWorkflowProposalDto` (`503 AI_NOT_CONFIGURED` if disabled; `422 AI_INVALID_PROPOSAL` on invalid/unsafe output; never saves or executes) |
| [ADDED] | POST | `/ai/executions/:executionId/diagnose` | User (`EDITOR+`) | Diagnose a `FAILED`/`CANCELLED` execution against its immutable `WorkflowVersion` -> `SelfHealingResponseDto` (`REPAIR_PROPOSED` / `NO_WORKFLOW_REPAIR_RECOMMENDED` / `INSUFFICIENT_EVIDENCE`; stateless, never applies/executes) |

### 2.10 Workflow Version Control & Graph Diff *(Implemented in Phase 10)*
| Tag | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| [ADDED] | GET | `/workflows/:id/versions` | User (`VIEWER+`) | Paginated history ordered deterministically by `versionNumber DESC` (includes `isActive` and safe `createdBy: { id, displayName }`) |
| [ADDED] | GET | `/workflows/:id/versions/compare?from=<uuid>&to=<uuid>` | User (`VIEWER+`) | Deterministic field-level diff of two immutable snapshots (`WorkflowDiffResponseDto`) |
| [ADDED] | GET | `/workflows/:id/versions/:versionId` | User (`VIEWER+`) | Retrieve exact immutable version snapshot with `isActive` and safe `createdBy` |
| [ADDED] | POST | `/workflows/:id/versions/:versionId/restore` | User (`EDITOR+`) | Restore historical snapshot as a **new** version (`source: "RESTORE"`, `expectedRevision` optimistic concurrency; preserves all prior versions) |

> **Webhook URL note:** If `authMode = "url_secret"`, the secret is passed as `?token=<secret>` or `/webhooks/:pathToken` so `workflowId`/`triggerId` alone can never invoke a workflow. Exact route alias to be finalized in Phase 5.

## 3. Selected Key Request/Response Contracts

### 3.1 `POST /api/v1/workflows/:id/execute`
Request:
```json
{
  "versionId": "optional-uuid (if omitted, snapshots current draftGraph as AUTO_SNAPSHOT_ON_EXECUTE)",
  "triggerInput": { "orderId": "ORD-123", "total": 7500 },
  "idempotencyKey": "optional-client-key"
}
```
Response (`202 Accepted`):
```json
{
  "executionId": "uuid",
  "workflowId": "uuid",
  "workflowVersionId": "uuid",
  "status": "QUEUED",
  "correlationId": "uuid",
  "queuedAt": "2026-12-21T00:00:00.000Z"
}
```

### 3.2 `POST /api/v1/workflows/:id/simulate`
Request:
```json
{
  "versionId": "optional-uuid (defaults to draftGraph)",
  "triggerInput": { "orderId": "ORD-TEST", "total": 7500 },
  "strictMocking": false,
  "httpFixtures": [
    {
      "nodeId": "notify_review",
      "status": 200,
      "headers": { "content-type": "application/json" },
      "body": { "accepted": true }
    }
  ]
}
```
Response (`201 Created`):
```json
{
  "id": "uuid",
  "workflowId": "uuid",
  "status": "SUCCEEDED",
  "durationMs": 14,
  "nodeResults": [
    {
      "nodeId": "trigger_1",
      "nodeType": "webhook_trigger",
      "status": "SIMULATED",
      "output": { "body": { "orderId": "ORD-TEST", "total": 7500 } }
    },
    {
      "nodeId": "check_total",
      "nodeType": "condition",
      "status": "SIMULATED",
      "activeHandles": ["true"],
      "output": { "result": true, "matchedBranch": "true" }
    }
  ],
  "warnings": [
    {
      "code": "SIM_MOCKED_EXTERNAL_WRITE",
      "severity": "info",
      "nodeId": "notify_review",
      "message": "Simulated POST request using fixture; no live external call was made."
    }
  ],
  "logs": []
}
```

### 3.3 `POST /api/v1/webhooks/:workflowId/:triggerId`
- Requires workflow `status === 'ACTIVE'` and `activeVersionId IS NOT NULL`.
- Validates HTTP method, body size limit (`1 MB` default), auth signature/token using constant-time comparison (`crypto.timingSafeEqual`).
- Timestamp tolerance for HMAC: `±300s` (replay protection).
- Deduplicates using `Idempotency-Key` header (or configured header) within `dedup_window_seconds`.
- Response (`202 Accepted`):
```json
{
  "accepted": true,
  "executionId": "uuid",
  "deduplicated": false
}
```

## 4. Rate Limiting Baseline (Per Window)

| Endpoint Group | Limit | Key |
|---|---|---|
| `/auth/login`, `/auth/register` | `10 req / 15 min` | IP + normalized email |
| `/auth/refresh` | `30 req / 15 min` | IP |
| `/webhooks/*` | `120 req / min` | `workflowId:triggerId` + IP |
| `/ai/*` | `20 req / hour` | `userId` (workspace-configurable) |
| General authenticated API | `300 req / min` | `userId` |

Returns `429 RATE_LIMITED` with `Retry-After` header.

## 5. Realtime WebSocket Contract (Socket.IO)

- **Namespace:** `/realtime`
- **Auth:** Authenticated via access token cookie or handshake `auth.token`; server rejects unauthenticated sockets.
- **Authorization on subscribe:** Server verifies caller belongs to the workspace owning the requested `executionId` / `workflowId` before joining room.

### Client -> Server Events
- `execution:subscribe` `{ executionId: string }` -> ack `{ ok: true, lastSequence: number }`
- `execution:unsubscribe` `{ executionId: string }`
- `workflow:subscribe` `{ workflowId: string }`
- `workflow:unsubscribe` `{ workflowId: string }`

### Server -> Client Events
Every event includes `{ executionId, sequence, timestamp }`:
- `execution:status` `{ executionId, sequence, status, errorCode?, errorMessage?, durationMs?, timestamp }`
- `node:status` `{ executionId, sequence, nodeId, attempt, status, activeHandles?, skipReason?, outputSummary?, errorCode?, errorMessage?, durationMs?, timestamp }`
- `execution:log` `{ executionId, sequence, nodeId?, level, message, meta?, timestamp }`
