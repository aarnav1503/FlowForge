# 01 — Production Deployment Guide

> Status: **Phase 11 Operational Guide** (Template for controlled deployment; no live deployment performed by this repository.)

## 1. Prerequisites & Runtime
- **Node.js:** `22 LTS` (`>=22.0.0`), **pnpm:** `10.6.1` (via Corepack).
- **PostgreSQL:** `16+` (managed service or hardened container with automated backups & TLS).
- **Redis:** `7+` with AOF persistence (`--appendonly yes`), password authentication (`requirepass`), and TLS in untrusted networks.
- **Reverse Proxy:** TLS terminator (Nginx, Caddy, Envoy, or cloud ALB) enforcing HTTPS (`TLS 1.2+`) and HSTS.

## 2. Required Production Environment Variables
Generate unique CSPRNG secrets outside the repository (never commit `.env`):
- `NODE_ENV=production`
- `DATABASE_URL` (PostgreSQL connection URI with TLS, e.g. `?sslmode=require`)
- `REDIS_URL` (authenticated `rediss://` or private-network `redis://`)
- `JWT_ACCESS_SECRET` (`>= 32` random chars; placeholder/weak values crash startup)
- `CREDENTIAL_ENCRYPTION_KEY` (64-hex chars / 32-byte key; placeholder/weak values crash startup)
- `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` (optional CSV of prior keys during rotation)
- `AUTH_COOKIE_SECURE=true` (`false` is rejected in `production`)
- `API_CORS_ORIGINS` (explicit comma-separated HTTPS origins; wildcard `*` is rejected in `production`)
- Optional AI vars: `AI_GENERATION_ENABLED`, `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`

## 3. Container Build & Deployment Sequence
1. Build API image from repo root: `docker build -f apps/api/Dockerfile -t flowforge-api:<tag> .`
2. Build Worker image from repo root: `docker build -f apps/worker/Dockerfile -t flowforge-worker:<tag> .`
3. Build Web SPA image from repo root: `docker build -f apps/web/Dockerfile --build-arg VITE_API_BASE_URL=https://<api-origin>/api/v1 -t flowforge-web:<tag> .`
4. Run additive database migrations **once** before rolling containers:
   `pnpm --filter @flowforge/api exec prisma migrate deploy`
5. Start API (`3001`) behind reverse proxy; wait for `GET /api/v1/health/ready` (`200`).
6. Start Worker (`3002`, internal only — **never expose publicly**); verify `GET /api/v1/health/workers` (authenticated) reports `HEALTHY`.
7. Start Web SPA (`8080`, internal behind reverse proxy; health check `/healthz`).
8. Assign a unique `WORKER_ID` per worker replica.

## 4. Operator Prerequisites Remaining
- Provision TLS certificates, DNS, WAF/ingress rate limits, managed PG/Redis credentials, and secret manager integration (e.g. Vault / AWS Secrets Manager / GCP Secret Manager).
- Review all 13 `pnpm audit --prod` advisories (0 critical, 7 high, 6 moderate) documented in `docs/security/01-threat-model-and-audit.md` before internet-facing go-live.
- Configure log aggregation and alerting against `/api/v1/health/ready`, worker staleness, and queue depth.
