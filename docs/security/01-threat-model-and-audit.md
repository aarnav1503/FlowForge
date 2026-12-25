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

## 4. Production vs. Development-Only Dependency Advisory Disclosure (v1.0.0)

### Production Dependencies (`corepack pnpm audit --prod`, enforced by `scripts/ci-audit.mjs`)
Totals: **3 total — 0 critical, 2 high (documented exceptions), 1 moderate, 0 low**.

| Advisory ID | Severity | Package | Installed | Patched | Exposure / Mitigation | Target |
|---|---|---|---|---|---|---|
| `GHSA-mrhx-c7xc-m3w5` | **HIGH** | `zod` | `3.25.76` | `>=4.6.6` | Direct dep across all 6 workspaces; Zod 4 breaks `_def` introspection in `packages/node-sdk/src/manifest.ts` and 26 files. Mitigated by `2 MB` JSON / `1 MB` webhook caps and workflow graph limits. | `v1.1.0` |
| `GHSA-ggr8-5vv4-36mx` | **HIGH** | `deepmerge-ts` | `7.1.5` | `>=8.0.0` | Transitive CLI/config-time dep via `@prisma/config@6.19.3`; not imported by `@prisma/client` runtime queries. | `v1.1.0` |
| `GHSA-r9w7-75q6-r884` | **MODERATE** | `cron-parser` | `4.9.0` | `>=5.10.1` | Transitive via `bullmq@5.81.6`; unreachable because FlowForge uses its own DB-backed `ScheduledTriggerDispatcher`. | `v1.1.0` |

### Development-Only Dependencies (`corepack pnpm audit`, excluded from runtime images)
Totals: **11 dev-only — 2 critical, 1 high, 7 moderate, 1 low** (left untouched to avoid unrequested major dev-tool upgrades during v1.0.0 finalization):
- **Critical (2):** `tinypool@1.1.1` (`GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`) via `vitest@3.2.7`.
- **High (1):** `parse5@7.3.0` (`GHSA-wp8c-jm64-5g84`) via `vitest@3.2.7 > jsdom@26.1.0`.
- **Moderate (7):** `vitest@3.2.7` (`GHSA-82fw-gwwq-j7x9`), `@vitest/mocker@3.2.7` (`GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8`), `glob@13.0.6` (`GHSA-3g3m-2fjr-6pw4`, `GHSA-qxr8-q827-836c`) & `minimatch@10.2.6` (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`) via `@nestjs/cli@11.0.24`.
- **Low (1):** `esbuild@0.27.7` (`GHSA-g7r4-m6w7-qqqr`) via `tsup@8.5.1`.

## 5. Verified Existing Controls (Reused)
- **Passwords:** `Argon2id` hashing; zero password hashes in responses/logs.
- **Sessions:** Opaque 32-byte CSPRNG refresh tokens stored SHA-256 hashed; token-family reuse detection revokes entire family.
- **CSRF & Cookies:** `HttpOnly`, `SameSite=Lax`, `Secure` (enforced true in prod), scoped refresh path `/api/v1/auth`, `CsrfOriginMiddleware`.
- **RBAC & IDOR:** Workspace membership checks on every REST route and Socket.IO subscribe/replay handler.
- **Webhooks:** Raw-body HMAC-SHA256, `timingSafeEqual`, ±300s timestamp window, replay digest, delivery-ID uniqueness, per-trigger rate limit, `1 MB` payload cap.
- **Simulation Isolation:** Dedicated `SimulationNodeRegistry`, zero network/queue/execution-table access, `@flowforge/node-sdk/evaluators`.
- **AI & Self-Healing:** Prompt-injection XML delimiters, recursive redaction, zero tools/function calling, raw prototype-key rejection, strict Zod + DAG validation, zero silent mutation/execution.
- **Version Control:** Immutable snapshots, `FOR UPDATE` row locking, SHA-256 canonical hashes, optimistic concurrency on restore.
