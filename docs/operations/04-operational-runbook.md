# 04 — Operational Runbook

## 1. Starting & Stopping Services
- **Infrastructure (local):** `docker compose up -d` / `docker compose down` (data persists in named volumes `flowforge_pgdata`, `flowforge_redisdata`).
- **API:** `pnpm --filter @flowforge/api dev` (dev) or `node apps/api/dist/main.js` (prod). Graceful shutdown drains HTTP connections and closes Redis/Prisma.
- **Worker:** `pnpm --filter @flowforge/worker dev` (dev) or `node apps/worker/dist/index.js` (prod). On `SIGTERM`/`SIGINT`, emits `SHUTTING_DOWN` heartbeat, stops scheduler/republish timers, drains BullMQ workers, and closes connections.

## 2. Health & Monitoring Signals
- **API liveness:** `GET /api/v1/health/live` (`200` when process is alive).
- **API readiness:** `GET /api/v1/health/ready` (`200` when PostgreSQL + Redis are up; `503` otherwise; includes minimal `workers: { status, activeCount }`).
- **Worker health (authenticated):** `GET /api/v1/health/workers` (shows `HEALTHY`, `SHUTTING_DOWN`, `STALE`, `ageMs`, `activeJobs`, `queues`, `instanceId`).
- **Worker local probe (internal only):** `GET http://worker:3002/health/live` and `/health/ready`.

## 3. Recommended Alert Thresholds
- API `/health/ready` returning `503` for > 30s.
- `workers.activeCount == 0` when live execution/triggers are enabled.
- Elevated `STALE` worker count or repeated `WORKER_INTERRUPTED` failures.
- Sustained `5xx`, `QUEUE_UNAVAILABLE`, `AI_UNAVAILABLE`, or `429` spikes.
- `execution_events` rows with `published_at IS NULL` older than 60s.

## 4. Triage Recipes
- **Failed execution:** Query `GET /api/v1/executions/:id`, `/logs`, and `/events`; optionally invoke `POST /api/v1/ai/executions/:id/diagnose` (if AI configured) for structured diagnosis.
- **Stuck `RUNNING` execution after crash:** Restart worker; recovery marks interrupted `RUNNING` nodes as `FAILED` (`WORKER_INTERRUPTED`) without blind-retrying non-idempotent writes.
- **Redis outage:** API `/health/ready` reports `503`; PostgreSQL writes remain durable; worker pauses polling and recovers via `republishUnpublished()` sweep once Redis returns.
- **Database outage:** API returns `503`; stop accepting external webhooks until PG connectivity returns; verify connection pool limits and slow queries upon recovery.
