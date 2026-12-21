# 07 — Triggers, Scheduling & Integration Abstraction

> Status: **Phase 5 Implemented (Backend & Worker)**  
> Related: [02-system-architecture.md](./02-system-architecture.md), [06-security-baseline.md](./06-security-baseline.md), [01-api-contracts.md](../api/01-api-contracts.md)

---

## 1. Trigger Architecture

All external events (webhooks and schedules) enter the **existing Phase 4 `workflow-execution` BullMQ pipeline** and execute an immutable pinned `WorkflowVersion`.

- Each `Trigger` binds to a specific `workflow_version_id` via composite FK `(workflow_version_id, workflow_id) -> workflow_versions(id, workflow_id)`.
- Updating a trigger's config or disabling/deleting it never alters an already-running execution.
- Triggers cannot be created or enabled for invalid workflows (validated in `execute` mode).

## 2. Webhook Security & Delivery Semantics

- **URL:** `/api/v1/webhooks/:pathToken` where `pathToken` is 32 CSPRNG bytes (`base64url`).
- **Secret storage:** Signing secrets are encrypted at rest with **AES-256-GCM** (`secret_ciphertext`, `secret_iv`, `secret_auth_tag`, `secret_key_version`, `secret_hint`). Plaintext secrets are returned **exactly once** on creation and rotation.
- **Authentication modes:**
  - `HMAC_SHA256`: `x-flowforge-signature: sha256=<hex>` over `${timestamp}.${rawBody}` verified with `crypto.timingSafeEqual`, paired with `x-flowforge-timestamp` within `±WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS` (default `300s`).
  - `HEADER_TOKEN`: `x-flowforge-token` verified via SHA-256 digest + `crypto.timingSafeEqual`.
- **Additional guards:** Per-trigger Redis rate limiting (`WEBHOOK_RATE_LIMIT_PER_MIN`, default `120/min` -> `429 Retry-After`), Content-Type allowlist (`415`), payload byte cap (`WEBHOOK_MAX_PAYLOAD_BYTES`, default `1 MB` -> `413`), header redaction on persisted deliveries and trigger payloads.
- **Duplicate delivery behavior:**
  - **With delivery ID** (`idempotency-key` / `x-flowforge-delivery-id`): unique DB constraint `(trigger_id, delivery_id)` guarantees at most one execution. Retries return `200 OK` `{ accepted: true, deduplicated: true, executionId }`.
  - **Without delivery ID:** Each validly signed event with a fresh timestamp/signature is accepted (`deliveryId: null`). Exact `(triggerId, timestamp, signature)` replays inside `2 × tolerance` are blocked via Redis `SET NX EX` (`401 WEBHOOK_REPLAY_DETECTED`).

## 3. Scheduled Triggers, Timezones & DST

- Uses standard **5-field cron expressions** (`minute hour day-of-month month day-of-week`) with explicit **IANA timezone** validation (`Intl.DateTimeFormat`).
- **DST behavior:**
  - *Spring-forward (nonexistent wall-clock time):* skipped forward to the next valid occurrence.
  - *Fall-back (ambiguous repeated wall-clock hour):* triggers on the first UTC instant matching the wall time and advances monotonically (`nextRunAt > previous`).
- **Persistence & Multi-Worker Safety:**
  - `ScheduledTriggerDispatcher` polls PostgreSQL every `SCHEDULER_POLL_INTERVAL_MS` (`10s` default) using `FOR UPDATE OF t SKIP LOCKED`.
  - Unique `(trigger_id, scheduled_for)` constraint on `workflow_executions` and deterministic BullMQ `jobId` prevent duplicate runs.
- **Missed-Run / Catch-Up Policy** (grace window `120s`):
  - `SKIP_MISSED` (default): skips all overdue runs and advances `next_run_at` strictly past `now`.
  - `RUN_ONCE`: executes at most **1** catch-up run regardless of downtime length, then advances `next_run_at` strictly past `now` (never unbounded catch-up bursts).

## 4. Integration Abstraction (`@flowforge/node-sdk`)

`IntegrationRegistry` and `IntegrationAdapter` (`packages/node-sdk/src/integrations.ts`) establish the vendor-neutral contract for future provider integrations:
- Provider manifest (`id`, `displayName`, `description`, `authTypes`, `capabilities`)
- `IntegrationConnectionRef` referencing credentials strictly by `credentialRefId` UUID (never raw secrets)
- Explicit dependency: full encrypted Credential Vault is deferred to a subsequent phase.
