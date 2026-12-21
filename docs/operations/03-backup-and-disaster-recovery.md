# 03 — Backup & Disaster Recovery Guide

## 1. PostgreSQL (Durable Source of Truth)
- **Automated backups:** Enable continuous WAL archiving / PITR plus daily `pg_dump --format=custom --no-owner` snapshots encrypted at rest off-host.
- **Manual backup example:**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file="flowforge-$(date -u +%Y%m%dT%H%M%SZ).dump"
  ```
- **Restore validation (never restore blindly onto live DB):**
  1. Restore into an isolated staging database with `pg_restore --no-owner --dbname="$RESTORE_DB_URL" <file>.dump`.
  2. Run `pnpm --filter @flowforge/api exec prisma migrate status`.
  3. Verify row counts for `users`, `workspaces`, `workflows`, `workflow_versions`, `workflow_executions`, `execution_events`, and `triggers`.
  4. Verify sample encrypted webhook decryption with the backed-up `CREDENTIAL_ENCRYPTION_KEY`.

## 2. Redis (Queues, Rate Limits, Heartbeats, Pub/Sub)
- Local Compose enables AOF persistence (`--appendonly yes`).
- If Redis state is lost:
  - Durable execution history (`workflow_executions`, `execution_events`, `execution_logs`) remains intact in PostgreSQL and recoverable via cursor replay.
  - In-flight BullMQ jobs not persisted in Redis require operator review (`status = RUNNING` / `QUEUED` rows); schedules resume cleanly from PostgreSQL `triggers.next_run_at` with bounded catch-up (`SKIP_MISSED` / `RUN_ONCE`).

## 3. Rollback Limitations
- Migrations in this repository are strictly additive (`20261220192633` through `20261221172545`). Always take a verified DB backup before running `prisma migrate deploy`.
- Rolling back application code across an additive migration is usually safe while new columns/tables remain unused; destructive down-migrations are intentionally avoided.
