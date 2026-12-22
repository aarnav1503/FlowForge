# 01 — Threat Model & Phase 11 Security Audit

> Status: **Phase 11 Audit Complete**  
> Scope: Backend (`apps/api`, `apps/worker`), shared packages (`packages/*`), Docker/Compose, and CI.

## 1. Assets Requiring Protection
- User passwords (`Argon2id` hashes), JWT signing secrets (`JWT_ACCESS_SECRET`), refresh-session token hashes.
- Master encryption key (`CREDENTIAL_ENCRYPTION_KEY` / `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS`), encrypted webhook secrets.
- Workspace-scoped workflows, immutable `WorkflowVersion` snapshots, execution payloads/outputs/logs, simulation runs.
- AI provider API keys (`AI_API_KEY`).
- Database and Redis credentials.

## 2. Trust Boundaries
1. Public internet -> Reverse proxy / TLS terminator -> `apps/api` (port `3001`).
2. External webhook callers -> `POST /api/v1/webhooks/:pathToken` (raw-body HMAC-SHA256 / header token auth).
3. Authenticated browsers -> Socket.IO `/realtime` (handshake middleware auth + origin allowlist).
4. `apps/api` & `apps/worker` -> PostgreSQL (`5432`) & Redis (`6379`) (internal loopback/private network only).
5. `apps/worker` -> External HTTP/HTTPS destinations (SSRF guard + DNS pinning + redirect revalidation).
6. `apps/api` -> External AI providers (`openai_compatible` / `anthropic`, zero tools, untrusted output validation).

## 3. Audit Findings & Remediation Status

| ID | Severity | Area | Finding | Remediation Status |
|---|---|---|---|---|
| SEC-01 | **HIGH** | Env / Secrets | Production env validation accepted placeholder/repeated-character secrets, `AUTH_COOKIE_SECURE=false`, and wildcard `*` CORS. | **FIXED** (`apps/api/src/env.ts` + tests) |
| SEC-02 | **MEDIUM** | Auth / JWT | Access tokens pinned `HS256` but lacked `issuer` and `audience` claims; `refreshToken` lacked max length. | **FIXED** (`auth.service.ts`, `auth.dto.ts` + tests) |
| SEC-03 | **MEDIUM** | Encryption | `decryptSecret` supported only a single active key (no zero-downtime key rotation). | **FIXED** (`decryptSecretWithKeyring`, `reEncryptSecretEnvelope`, `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS`, wired in `triggers.service.ts` + tests) |
| SEC-04 | **MEDIUM** | Docker | Compose bound PostgreSQL/Redis ports on `0.0.0.0` without `no-new-privileges` or resource limits; no production Dockerfiles existed. | **FIXED** (`docker-compose.yml`, `apps/api/Dockerfile`, `apps/worker/Dockerfile`) |
| SEC-05 | **MEDIUM** | CI/CD | No GitHub Actions workflow existed for frozen-lockfile install, lint, build, typecheck, tests, schema check, secret check, or audit. | **FIXED** (`.github/workflows/ci.yml`) |
| SEC-06 | **LOW** | SSRF | Expanded/deprecated IPv4-mapped/compatible IPv6 notations (`0:0:0:0:0:ffff:127.0.0.1`, `::127.0.0.1`) and `x-auth-token`/`private-token` cross-origin stripping could be tightened. | **FIXED** (`ssrf-guard.ts` + tests) |
| SEC-07 | **HIGH (2 Exceptions)** | Supply Chain | **Remediated 10 of 13 prod advisories** (`@nestjs/swagger` `11.0.0`→`11.4.8`, `bullmq` `5.43.0`→`5.81.6`, plus safe overrides `bullmq>semver: 7.8.6` and `@prisma/config>effect: 3.22.1`). Remaining prod advisories: **3 total (0 critical, 2 high, 1 moderate)** — `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5`, HIGH, requires major `zod@4.x`), `deepmerge-ts@7.1.5` (`GHSA-ggr8-5vv4-36mx`, HIGH, CLI/config-time only via `@prisma/config@6.19.3`, requires major `deepmerge-ts@8.x`), and `cron-parser@4.9.0` (`GHSA-r9w7-75q6-r884`, MODERATE, via `bullmq@5.81.6`, unreachable because FlowForge uses its own DB-backed scheduler). | **DOCUMENTED** (enforced via `scripts/ci-audit.mjs` in CI — fails on any critical or unlisted high advisory) |

## 4. Verified Existing Controls (Reused)
- **Passwords:** `Argon2id` hashing; zero password hashes in responses/logs.
- **Sessions:** Opaque 32-byte CSPRNG refresh tokens stored SHA-256 hashed; token-family reuse detection revokes entire family.
- **CSRF & Cookies:** `HttpOnly`, `SameSite=Lax`, `Secure` (enforced true in prod), scoped refresh path `/api/v1/auth`, `CsrfOriginMiddleware`.
- **RBAC & IDOR:** Workspace membership checks on every REST route and Socket.IO subscribe/replay handler.
- **Webhooks:** Raw-body HMAC-SHA256, `timingSafeEqual`, ±300s timestamp window, replay digest, delivery-ID uniqueness, per-trigger rate limit, `1 MB` payload cap.
- **Simulation Isolation:** Dedicated `SimulationNodeRegistry`, zero network/queue/execution-table access, `@flowforge/node-sdk/evaluators`.
- **AI & Self-Healing:** Prompt-injection XML delimiters, recursive redaction, zero tools/function calling, raw prototype-key rejection, strict Zod + DAG validation, zero silent mutation/execution.
- **Version Control:** Immutable snapshots, `FOR UPDATE` row locking, SHA-256 canonical hashes, optimistic concurrency on restore.
