# 06 — Security & Reliability Baseline

> Status: **Phase 0 Proposal (Pending Approval)**  
> Applies to: `apps/web`, `apps/api`, `apps/worker`, `packages/*`

Security controls are designed into the baseline rather than bolted on in Phase 10.

## 1. Threat Model Summary (High-Value Risks in v1)

| Threat | Vector | Primary Mitigation |
|---|---|---|
| **SSRF** | User configures `http_request` targeting `127.0.0.1`, RFC1918, IPv6 ULA, or cloud metadata (`169.254.169.254`) | Pre-request DNS resolution check + custom socket lookup pin + redirect hop revalidation + protocol allowlist (`http:`/`https:`) |
| **Secret Leakage** | Credentials exposed in API responses, logs, workflow exports, `ExecutionLog`, `NodeExecution.output`, or AI prompts | AES-256-GCM encryption at rest, write-only API, centralized redactor on all logs/outputs/AI inputs, `credentials` root banned in template engine |
| **Code Injection / RCE** | Malicious expressions in `condition`/`set_data` or AI-generated patch | Zero `eval` / `new Function` / `vm`; pure AST expression resolver; strict Zod schema validation; no shell/code node in v1 |
| **Cross-Workspace Data Access (IDOR)** | Guessing another user's `workflowId`, `executionId`, `credentialId`, or WS room | Every DB query and WS subscribe handler enforces `workspaceId` from authenticated membership context |
| **Webhook Spoofing & Replay** | Unauthorized caller invokes `/webhooks/:workflowId/:triggerId` or replays valid request | Mandatory auth (`HMAC_SHA256` with ±300s timestamp window, `HEADER_TOKEN`, or CSPRNG `URL_SECRET`), `timingSafeEqual`, idempotency dedup |
| **Prompt Injection / Unsafe AI Mutation** | Malicious payload in failed node output tricks LLM into emitting dangerous workflow patch | Treat execution data strictly as untrusted data; validate all AI output with canonical Zod + DAG validator; human approval required; AI never touches credentials |
| **DoS / Resource Exhaustion** | Huge graph JSON, infinite delay, huge HTTP response, ReDoS regex, brute-force auth | Structural limits, bounded queues/concurrency, response byte caps, safe regex checks, rate limiting |

## 2. Authentication & Authorization

- **Password hashing:** `Argon2id` (memory-hard; never plain SHA/bcrypt legacy defaults).
- **Tokens:**
  - Access token: JWT signed with strong CSPRNG secret (`>= 256-bit` via env) or RS256/EdDSA, TTL `15m`.
  - Refresh token: opaque CSPRNG token (`32 bytes`), SHA-256 hashed in `refresh_sessions`, TTL `7d`, rotated on every use with `family_id` reuse detection.
- **Session transport:** `HttpOnly; SameSite=Lax; Secure (prod)` cookies (with `Authorization: Bearer` accepted for programmatic access).
- **Authorization guard:** Global deny-by-default auth guard on `/api/v1/*`; only `/health/*`, `/auth/register`, `/auth/login`, `/auth/refresh`, and `/webhooks/*` (using webhook-specific auth) opt out explicitly.
- **Workspace isolation:** All queries for workflows, versions, credentials, executions, simulations, and AI proposals include `WHERE workspace_id = $activeWorkspaceId`. Role checks (`OWNER/ADMIN/EDITOR/VIEWER`) centralized in a workspace policy guard.

## 3. Secrets & Credential Vault

- **At-rest encryption:** AES-256-GCM authenticated encryption using a 32-byte master key loaded from environment (`CREDENTIAL_ENCRYPTION_KEY`) in local/single-node mode, tagged with `key_version` integer to enable future KMS integration and zero-downtime key rotation.
- **Per-record random IV:** Unique 12-byte nonce per encryption call; never reuse IVs.
- **Write-only API contract:**
  - After creation, `GET /credentials` and `GET /credentials/:id` return only `id`, `name`, `type`, `secretHint` (e.g., last 4 chars only if length >= 12, else `"••••"`), and timestamps.
  - Exporting or duplicating a workflow strips or clears secret references appropriately (never embeds secret values).
- **Just-in-time resolution:** Only `apps/worker` decrypts credentials inside `ctx.credentials.get(slot)` for the specific node executing at that instant. Decrypted values are never stored on `NodeExecution`, `ExecutionLog`, `trigger_payload`, or `AIProposal`.
- **Environment hygiene:** `.env`, `.env.local`, and private keys are strictly `.gitignore`d; `.env.example` contains only placeholder keys and startup validates required env vars with Zod.

## 4. Centralized Redaction Policy

Every log entry, error message, `trigger_payload` snapshot, `http_request` output header map, and AI diagnostic bundle passes through a shared redactor (`packages/node-sdk` / `packages/shared`):

- **Sensitive header names (case-insensitive):** `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-flowforge-signature`, `x-webhook-secret`.
- **Sensitive object key patterns:** `password`, `passwd`, `secret`, `token`, `apiKey`, `api_key`, `accessToken`, `refreshToken`, `privateKey`, `clientSecret`, `credential`.
- **Known-value scrubbing:** Within an executing node, exact string values of any decrypted credential retrieved by that node are scrubbed from its emitted logs, error message, and serialized output before leaving the worker.
- **Placeholder format:** `"[REDACTED]"`.
- **Stack traces:** Never returned to clients or sent to AI providers in production.

## 5. Hardened `http_request` Node (SSRF Defense-in-Depth)

1. **Scheme allowlist:** Only `http:` and `https:` permitted. Reject `file:`, `ftp:`, `data:`, `gopher:`, etc.
2. **Static pre-validation:** Reject obvious loopback/metadata hostnames (`localhost`, `*.localhost`, `metadata.google.internal`) during workflow validation.
3. **Runtime DNS resolution & pinning:**
   - Resolve hostname via DNS prior to connecting.
   - Reject **every** resolved IP matching blocked ranges:
     - IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (CGNAT), `127.0.0.0/8`, `169.254.0.0/16` (link-local & AWS/GCP/Azure metadata), `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`.
     - IPv6: `::/128`, `::1/128`, `fc00::/7` (ULA), `fe80::/10` (link-local), IPv4-mapped IPv6 (`::ffff:x.x.x.x` normalized & checked against IPv4 blocks!).
   - Pin the validated IP on the outbound socket lookup function to defeat **DNS rebinding (TOCTOU)**.
4. **Redirect safety:** Handle redirects manually (max `5` hops) and run full scheme + DNS + IP validation on every redirect `Location`. Strip `Authorization` / `Cookie` headers on cross-origin redirects.
5. **Resource caps:**
   - Default connect/request timeout `30s` (hard max `120s`).
   - Stream response and abort immediately if received bytes exceed `maxResponseBytes` (`5 MB` default).
6. **Non-idempotent retry protection:** `POST`, `PUT`, `PATCH`, `DELETE` default to `maxAttempts: 1`.
7. **Admin override:** `allowPrivateNetwork` defaults to `false` everywhere; no user-editable workflow setting can toggle it.

## 6. AI Safety & Data Governance

- Before sending context to any AI provider:
  - Strip all credentials, auth headers, webhook secrets, and raw stack traces.
  - Truncate node inputs/outputs to safe bounded samples (e.g., max `4 KB` per node sample).
  - Run the centralized redactor across the entire prompt bundle.
- Require explicit structured JSON output validated by Zod.
- Run the exact same canonical workflow schema + DAG + static SSRF validator on generated graphs and repair patches.
- **Repair patches are computed deterministically by the backend** from `WorkflowPatchOp[]` against `baseVersionId` — never blindly trust a full workflow JSON emitted by the LLM when applying a patch.
- **No silent mutations:** Every proposal starts as `PENDING_REVIEW` and requires explicit user approval.
- Graceful degraded mode: App remains 100% functional if no AI provider key is configured (`POST /ai/*` returns `503 AI_PROVIDER_UNAVAILABLE`).

## 7. Security Headers & HTTP Hardening

- `Helmet` security headers (CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Strict-Transport-Security` in prod).
- Strict CORS allowlist (never `*` with credentials).
- Global request body size limit (`1 MB` standard; `2 MB` max for workflow graph endpoints).
- Parameterized queries only via Prisma (zero raw SQL string interpolation).

## 8. Operational Reliability Baseline

- Structured JSON logs (Pino) with `correlationId`, `workspaceId`, `executionId`, `nodeId`, `workerId`.
- Separate `/health/live` (process alive) and `/health/ready` (PostgreSQL + Redis connected) endpoints.
- Graceful shutdown (`SIGTERM`/`SIGINT`): API stops accepting new requests and drains in-flight requests; Worker stops claiming new BullMQ jobs and lets active jobs finish within grace period (`30s`) before closing DB/Redis cleanly.
- Automated backup/restore documentation for PostgreSQL + encryption key backup notice (losing `CREDENTIAL_ENCRYPTION_KEY` makes stored credentials unrecoverable).
- Required security tests in Phase 10 (and alongside each feature): SSRF blocked-IP matrix, DNS-rebinding mock, cross-workspace IDOR tests, credential write-only + redaction tests, webhook HMAC/replay/dedup tests, forbidden expression keys (`__proto__`, `constructor`, `credentials`).
