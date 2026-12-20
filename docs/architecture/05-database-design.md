# 05 — Database Design (PostgreSQL + Prisma)

> Status: **Phase 0 Proposal (Pending Approval)**  
> Database: **PostgreSQL 16+**  
> ORM: **Prisma** (schema to be created in Phase 1 under `apps/api/prisma/schema.prisma` or shared DB package)

## 1. Design Conventions

- **Primary keys:** UUID v4 (or UUID v7 if adopted in Phase 1) stored as native PostgreSQL `UUID`.
- **Timestamps:** `TIMESTAMPTZ` (`createdAt`, `updatedAt`) in UTC.
- **Enums:** Native PostgreSQL enums for stable lifecycle statuses (or checked strings if rapid evolution is expected — enums recommended for state machines).
- **JSONB vs Relational:**
  - Searchable, filterable, indexed lifecycle metadata -> relational columns.
  - Immutable graph snapshots, node configs/outputs, simulation reports, AI proposal payloads -> `JSONB`.
- **Secrets:** Never store plaintext credentials or webhook signing secrets. Store AES-256-GCM ciphertext + IV + auth tag + `keyVersion`.
- **Naming:** `snake_case` table/column names in PostgreSQL (`@map` / `@@map` in Prisma), `camelCase` in TypeScript.

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    User ||--o{ RefreshSession : has
    User ||--o{ WorkspaceMember : joins
    Workspace ||--o{ WorkspaceMember : contains
    Workspace ||--o{ Workflow : owns
    Workspace ||--o{ Credential : owns
    Workspace ||--o{ AIProposal : owns

    Workflow ||--o{ WorkflowVersion : snapshots
    Workflow ||--o{ WebhookEndpoint : exposes
    Workflow ||--o{ WorkflowExecution : runs
    Workflow ||--o{ SimulationRun : simulates
    Workflow ||--o{ AIProposal : targets

    WorkflowVersion ||--o{ WorkflowExecution : "executed as (immutable)"
    WorkflowVersion ||--o{ SimulationRun : "optional ref"
    WebhookEndpoint ||--o{ WorkflowExecution : "triggers"

    WorkflowExecution ||--o{ NodeExecution : contains
    WorkflowExecution ||--o{ ExecutionLog : emits
    NodeExecution ||--o{ ExecutionLog : "optional ref"
```

## 3. Table Specifications

### 3.1 `users`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `email` | `VARCHAR(320)` | UNIQUE, NOT NULL (stored lowercased & trimmed) |
| `password_hash` | `TEXT` | NOT NULL (Argon2id hash) |
| `display_name` | `VARCHAR(120)` | NOT NULL |
| `is_active` | `BOOLEAN` | NOT NULL, default `true` |
| `last_login_at` | `TIMESTAMPTZ` | NULL |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL |

### 3.2 `refresh_sessions` *(Phase 0 addition for secure logout/rotation — A-06)*
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `user_id` | `UUID` | FK -> `users.id` ON DELETE CASCADE |
| `token_hash` | `TEXT` | UNIQUE, NOT NULL (SHA-256 of opaque refresh token) |
| `family_id` | `UUID` | NOT NULL (detects refresh token reuse attacks) |
| `expires_at` | `TIMESTAMPTZ` | NOT NULL |
| `revoked_at` | `TIMESTAMPTZ` | NULL |
| `user_agent` | `VARCHAR(255)` | NULL |
| `ip_address` | `VARCHAR(64)` | NULL |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |

Indexes: `(user_id)`, `(family_id)`, `(expires_at)`.

### 3.3 `workspaces`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `name` | `VARCHAR(120)` | NOT NULL |
| `slug` | `VARCHAR(120)` | UNIQUE, NOT NULL |
| `is_personal` | `BOOLEAN` | NOT NULL, default `true` |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL |

### 3.4 `workspace_members` *(future-ready multi-user RBAC)*
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE CASCADE |
| `user_id` | `UUID` | FK -> `users.id` ON DELETE CASCADE |
| `role` | `ENUM('OWNER','ADMIN','EDITOR','VIEWER')` | NOT NULL, default `'OWNER'` |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |

Constraints: UNIQUE `(workspace_id, user_id)`. Index: `(user_id)`.

### 3.5 `workflows`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE RESTRICT |
| `created_by_id` | `UUID` | FK -> `users.id` ON DELETE SET NULL |
| `name` | `VARCHAR(160)` | NOT NULL |
| `description` | `TEXT` | NULL (max 2000 chars) |
| `status` | `ENUM('DRAFT','ACTIVE','PAUSED','ARCHIVED')` | NOT NULL, default `'DRAFT'` |
| `schema_version` | `VARCHAR(16)` | NOT NULL, default `'1.0'` |
| `draft_graph` | `JSONB` | NOT NULL (canonical `WorkflowDefinitionV1`) |
| `draft_revision` | `INTEGER` | NOT NULL, default `1` (optimistic concurrency lock) |
| `active_version_id` | `UUID` | NULL, FK -> `workflow_versions.id` (target for webhook triggers) |
| `latest_version_number` | `INTEGER` | NOT NULL, default `0` |
| `deleted_at` | `TIMESTAMPTZ` | NULL (soft delete — preserves execution history) |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL |

Indexes: `(workspace_id, deleted_at, updated_at DESC)`, `(workspace_id, status)`.

### 3.6 `workflow_versions` *(strictly immutable once inserted)*
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workflow_id` | `UUID` | FK -> `workflows.id` ON DELETE RESTRICT |
| `version_number` | `INTEGER` | NOT NULL (monotonic per workflow: 1, 2, 3...) |
| `label` | `VARCHAR(120)` | NULL (e.g., "Before webhook retry fix") |
| `change_description` | `TEXT` | NULL |
| `source` | `ENUM('MANUAL_SAVE','AUTO_SNAPSHOT_ON_EXECUTE','RESTORE','AI_REPAIR','AI_GENERATED')` | NOT NULL |
| `restored_from_version_id` | `UUID` | NULL, FK -> `workflow_versions.id` |
| `snapshot_name` | `VARCHAR(160)` | NOT NULL |
| `graph_json` | `JSONB` | NOT NULL (immutable canonical `WorkflowDefinitionV1`) |
| `graph_hash` | `CHAR(64)` | NOT NULL (SHA-256 of canonicalized graph JSON) |
| `schema_version` | `VARCHAR(16)` | NOT NULL |
| `created_by_id` | `UUID` | FK -> `users.id` ON DELETE SET NULL |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |

Constraints: UNIQUE `(workflow_id, version_number)`. Index: `(workflow_id, created_at DESC)`.

### 3.7 `credentials`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE RESTRICT |
| `name` | `VARCHAR(120)` | NOT NULL |
| `type` | `ENUM('BEARER_TOKEN','API_KEY','BASIC_AUTH','HMAC_SECRET')` | NOT NULL |
| `description` | `TEXT` | NULL |
| `encrypted_payload` | `BYTEA` / `TEXT` | NOT NULL (AES-256-GCM ciphertext, base64) |
| `iv` | `TEXT` | NOT NULL (12-byte random GCM nonce, base64) |
| `auth_tag` | `TEXT` | NOT NULL (16-byte GCM tag, base64) |
| `key_version` | `INTEGER` | NOT NULL, default `1` (supports key rotation) |
| `secret_hint` | `VARCHAR(16)` | NULL (e.g. `"••••a9f2"`, never full secret) |
| `created_by_id` | `UUID` | FK -> `users.id` ON DELETE SET NULL |
| `last_used_at` | `TIMESTAMPTZ` | NULL |
| `deleted_at` | `TIMESTAMPTZ` | NULL (soft delete / revoke) |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL |

Constraints: UNIQUE `(workspace_id, name)` WHERE `deleted_at IS NULL` (partial unique index via SQL migration).

### 3.8 `webhook_endpoints` *(Phase 0 addition for secure webhook routing — A-11)*
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workflow_id` | `UUID` | FK -> `workflows.id` ON DELETE CASCADE |
| `trigger_node_id` | `VARCHAR(64)` | NOT NULL |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE RESTRICT |
| `path_token` | `VARCHAR(64)` | UNIQUE, NOT NULL (CSPRNG token if `url_secret` or extra obfuscation) |
| `auth_mode` | `ENUM('HMAC_SHA256','HEADER_TOKEN','URL_SECRET')` | NOT NULL |
| `secret_credential_id` | `UUID` | NULL, FK -> `credentials.id` (stores HMAC/header token encrypted) |
| `expected_method` | `VARCHAR(10)` | NOT NULL, default `'POST'` |
| `is_enabled` | `BOOLEAN` | NOT NULL, default `true` |
| `dedup_window_seconds` | `INTEGER` | NOT NULL, default `86400` |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |
| `updated_at` | `TIMESTAMPTZ` | NOT NULL |

Constraints: UNIQUE `(workflow_id, trigger_node_id)`.

### 3.9 `workflow_executions`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE RESTRICT |
| `workflow_id` | `UUID` | FK -> `workflows.id` ON DELETE RESTRICT |
| `workflow_version_id` | `UUID` | FK -> `workflow_versions.id` ON DELETE RESTRICT |
| `webhook_endpoint_id` | `UUID` | NULL, FK -> `webhook_endpoints.id` ON DELETE SET NULL |
| `trigger_type` | `ENUM('MANUAL','WEBHOOK','RETRY')` | NOT NULL |
| `status` | `ENUM('QUEUED','VALIDATING','RUNNING','WAITING','CANCEL_REQUESTED','SUCCEEDED','FAILED','CANCELLED')` | NOT NULL |
| `idempotency_key` | `VARCHAR(128)` | NULL |
| `queue_job_id` | `VARCHAR(128)` | NULL |
| `worker_id` | `VARCHAR(128)` | NULL |
| `trigger_payload` | `JSONB` | NOT NULL (redacted of auth headers/cookies) |
| `error_code` | `VARCHAR(64)` | NULL |
| `error_message` | `TEXT` | NULL (sanitized) |
| `resume_at` | `TIMESTAMPTZ` | NULL (when `status = 'WAITING'`) |
| `triggered_by_id` | `UUID` | NULL, FK -> `users.id` ON DELETE SET NULL |
| `correlation_id` | `VARCHAR(64)` | NOT NULL |
| `last_sequence` | `INTEGER` | NOT NULL, default `0` (monotonic event/log seq) |
| `queued_at` | `TIMESTAMPTZ` | NOT NULL |
| `started_at` | `TIMESTAMPTZ` | NULL |
| `finished_at` | `TIMESTAMPTZ` | NULL |
| `duration_ms` | `INTEGER` | NULL |

Constraints: Partial UNIQUE `(webhook_endpoint_id, idempotency_key)` WHERE `idempotency_key IS NOT NULL`.  
Indexes: `(workspace_id, queued_at DESC)`, `(workflow_id, queued_at DESC)`, `(status, queued_at)` (for monitoring/recovery), `(resume_at)` WHERE `status = 'WAITING'`.

### 3.10 `node_executions`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `execution_id` | `UUID` | FK -> `workflow_executions.id` ON DELETE CASCADE |
| `node_id` | `VARCHAR(64)` | NOT NULL |
| `node_type` | `VARCHAR(64)` | NOT NULL |
| `node_version` | `INTEGER` | NOT NULL |
| `attempt` | `INTEGER` | NOT NULL, default `1` |
| `status` | `ENUM('PENDING','QUEUED','RUNNING','WAITING','RETRY_SCHEDULED','SUCCEEDED','FAILED','SKIPPED','CANCELLED')` | NOT NULL |
| `input_summary` | `JSONB` | NULL (redacted, size-capped) |
| `output` | `JSONB` | NULL (redacted, capped at `64 KB`) |
| `output_truncated` | `BOOLEAN` | NOT NULL, default `false` |
| `active_handles` | `TEXT[]` | NULL (e.g. `['true']` for Condition) |
| `skip_reason` | `VARCHAR(64)` | NULL (e.g. `'BRANCH_NOT_TAKEN'`, `'DISABLED'`, `'UPSTREAM_FAILED'`) |
| `error_code` | `VARCHAR(64)` | NULL |
| `error_message` | `TEXT` | NULL (sanitized) |
| `started_at` | `TIMESTAMPTZ` | NULL |
| `finished_at` | `TIMESTAMPTZ` | NULL |
| `duration_ms` | `INTEGER` | NULL |

Constraints: UNIQUE `(execution_id, node_id, attempt)`.  
Indexes: `(execution_id, started_at ASC)`.

### 3.11 `execution_logs`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `execution_id` | `UUID` | FK -> `workflow_executions.id` ON DELETE CASCADE |
| `node_execution_id` | `UUID` | NULL, FK -> `node_executions.id` ON DELETE CASCADE |
| `sequence` | `INTEGER` | NOT NULL (monotonic within `execution_id`) |
| `level` | `ENUM('DEBUG','INFO','WARN','ERROR')` | NOT NULL |
| `message` | `TEXT` | NOT NULL (redacted, max 4 KB) |
| `meta` | `JSONB` | NULL (redacted structured context) |
| `timestamp` | `TIMESTAMPTZ` | NOT NULL |

Constraints: UNIQUE `(execution_id, sequence)`.  
Indexes: `(execution_id, level)`, `(execution_id, timestamp ASC)`.

### 3.12 `simulation_runs`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE RESTRICT |
| `workflow_id` | `UUID` | FK -> `workflows.id` ON DELETE CASCADE |
| `workflow_version_id` | `UUID` | NULL, FK -> `workflow_versions.id` ON DELETE SET NULL |
| `created_by_id` | `UUID` | NULL, FK -> `users.id` ON DELETE SET NULL |
| `status` | `ENUM('SUCCEEDED','FAILED','INVALID')` | NOT NULL |
| `trigger_input` | `JSONB` | NOT NULL |
| `http_fixtures` | `JSONB` | NOT NULL, default `'[]'` |
| `node_results` | `JSONB` | NOT NULL (array of simulated node traces, outputs, active branches) |
| `warnings` | `JSONB` | NOT NULL, default `'[]'` (side-effect, unmocked HTTP, validation warnings) |
| `logs` | `JSONB` | NOT NULL, default `'[]'` |
| `duration_ms` | `INTEGER` | NOT NULL |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |

Indexes: `(workflow_id, created_at DESC)`.

### 3.13 `ai_proposals` *(present in `PLAN.md` §6.2; formalized here — A-09)*
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `UUID` | PK |
| `workspace_id` | `UUID` | FK -> `workspaces.id` ON DELETE RESTRICT |
| `workflow_id` | `UUID` | NULL, FK -> `workflows.id` ON DELETE SET NULL |
| `base_version_id` | `UUID` | NULL, FK -> `workflow_versions.id` ON DELETE SET NULL |
| `source_execution_id` | `UUID` | NULL, FK -> `workflow_executions.id` ON DELETE SET NULL |
| `kind` | `ENUM('GENERATE_WORKFLOW','REPAIR_WORKFLOW')` | NOT NULL |
| `status` | `ENUM('PENDING_REVIEW','APPROVED','REJECTED','SUPERSEDED','INVALID')` | NOT NULL |
| `provider` | `VARCHAR(64)` | NOT NULL (e.g. `'openai'`, `'anthropic'`, `'gemini'`) |
| `model` | `VARCHAR(128)` | NOT NULL |
| `prompt_summary` | `TEXT` | NULL (sanitized; never raw secrets) |
| `payload` | `JSONB` | NOT NULL (`AIWorkflowProposalPayload` or `AIRepairProposalPayload`) |
| `validation_issues` | `JSONB` | NOT NULL, default `'[]'` |
| `applied_version_id` | `UUID` | NULL, FK -> `workflow_versions.id` ON DELETE SET NULL |
| `created_by_id` | `UUID` | NULL, FK -> `users.id` ON DELETE SET NULL |
| `reviewed_by_id` | `UUID` | NULL, FK -> `users.id` ON DELETE SET NULL |
| `reviewed_at` | `TIMESTAMPTZ` | NULL |
| `created_at` | `TIMESTAMPTZ` | NOT NULL |

Indexes: `(workspace_id, status, created_at DESC)`, `(workflow_id, created_at DESC)`, `(source_execution_id)`.

## 4. `NodeDefinition` Storage Note

Per `PLAN.md` §7, `NodeDefinition` is **code-defined** inside `packages/node-sdk` and loaded into the immutable in-memory Node Registry at API/Worker startup. It is **not** stored as mutable database rows in v1, eliminating drift between database metadata and deployed runtime handlers.

## 5. Immutability, Soft-Delete & Retention Baseline

- `workflow_versions`: **append-only** (API exposes no `PATCH`/`DELETE`). Restore creates a **new** row with `source = 'RESTORE'` and `restored_from_version_id` populated.
- `workflows`: soft-deleted via `deleted_at` so historical `workflow_executions` and `workflow_versions` remain auditable.
- `credentials`: soft-deleted via `deleted_at`; API blocks deletion if referenced by an `ACTIVE` workflow's `active_version_id` unless explicitly forced.
- `execution_logs` / `refresh_sessions`: eligible for TTL pruning job in hardening phase (e.g., default 90-day log retention configurable, expired refresh sessions cleaned daily).
