# 08 — Execution Monitoring, Durable Events & Real-Time Observability

> Status: **Phase 6 Implemented (Backend, Worker & Shared Contracts)**  
> Related: [02-system-architecture.md](./02-system-architecture.md), [01-api-contracts.md](../api/01-api-contracts.md)

---

## 1. Event Architecture (PostgreSQL Source of Truth + Redis Pub/Sub Fan-Out)

1. **Durable write first:** Every execution lifecycle event is persisted to PostgreSQL (`execution_events`) with an atomic per-execution monotonic `sequence` (`workflow_executions.last_event_sequence`) and optional unique `dedup_key`.
2. **Safe payload bounds:** Event payloads pass through `redactSensitiveValue()` and `capPersistedOutput(..., 16 KB)` before persistence or publication.
3. **Best-effort realtime distribution:** After commit, the event is published to Redis Pub/Sub channel `flowforge:events` and stamped with `published_at`. Redis errors never abort or duplicate workflow executions; unpublished events remain recoverable via cursor replay.

### Event Types
- Execution: `EXECUTION_CREATED`, `EXECUTION_QUEUED`, `EXECUTION_STARTED`, `EXECUTION_WAITING`, `EXECUTION_RESUMED`, `EXECUTION_PROGRESS`, `EXECUTION_COMPLETED`, `EXECUTION_FAILED`, `EXECUTION_CANCELLED`
- Node: `NODE_STARTED`, `NODE_WAITING`, `NODE_RETRY_SCHEDULED`, `NODE_COMPLETED`, `NODE_FAILED`, `NODE_SKIPPED`, `NODE_CANCELLED`

## 2. Socket.IO Gateway (`/realtime`)

- **Authentication:** Validates JWT via `handshake.auth.token`, `Authorization: Bearer <token>`, or `ff_access_token` cookie. Missing, invalid, expired, or inactive-user connections are immediately disconnected without leaking error details.
- **Authorization:** Every `execution:subscribe`, `execution:replay`, and `workspace:subscribe` verifies workspace membership server-side (`NOT_FOUND` for unauthorized/missing executions, `FORBIDDEN` for unauthorized workspaces).
- **Events:**
  - Client -> Server: `execution:subscribe` (`{ executionId, afterSeq? }`), `execution:unsubscribe`, `execution:replay` (`{ executionId, afterSeq, limit? }`), `workspace:subscribe` (`{ workspaceId }`), `workspace:unsubscribe`
  - Server -> Client: `execution:event` (`ExecutionEventEnvelope`)

## 3. Worker Health & Heartbeats

- Workers publish `WorkerHeartbeatPayload` to Redis key `flowforge:worker:<workerId>` (`EX WORKER_HEARTBEAT_TTL_SECONDS`, default `30s`) every `WORKER_HEARTBEAT_INTERVAL_MS` (`5s`) and register inside set `flowforge:workers`.
- On `SIGTERM`/`SIGINT`, workers immediately emit `status: "SHUTTING_DOWN"` before draining queues.
- API classifies heartbeats dynamically:
  - `HEALTHY`: `ageMs <= WORKER_STALE_THRESHOLD_MS` (`15s` default)
  - `SHUTTING_DOWN`: explicit graceful termination state
  - `STALE`: heartbeat missing, expired, or older than `15s`
- Public `GET /api/v1/health/ready` exposes only `{ status: "up" | "degraded", activeCount }`.
- Authenticated `GET /api/v1/health/workers` exposes per-worker snapshots and counts.

## 4. Retention Strategy (Documented, Non-Destructive)

Execution history and events are never silently deleted. For high-volume deployments, schedule an explicit archival/pruning job targeting `execution_events` and `execution_logs` older than your retention window (e.g. 90 days) while retaining `workflow_executions` summary rows.
