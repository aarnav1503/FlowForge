# Changelog

All notable changes to FlowForge are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [1.0.0] — Release Candidate (Initial Release, Phases 0–25)

### Added
- **Visual workflow builder** (`/workflows`, `/workflows/:workflowId`): React Flow (`@xyflow/react`) canvas with node picker, drag/connect/delete, port compatibility and cycle prevention, undo/redo, debounced autosave, leave guard, and workflow CRUD with optimistic concurrency (`draftRevision`).
- **Canonical node registry & configuration:** Dual-export `@flowforge/node-sdk` (`/manifest` browser-safe, `/runtime` server-only, `/evaluators` pure shared logic) with 7 canonical node types (`manual_trigger`, `webhook_trigger`, `http_request`, `condition`, `transform`, `delay`, `merge`), dedicated schema-driven forms, nested condition trees, literal type-safe Transform mappings, and unknown-property preservation.
- **Workflow simulation** (editor `Simulate` mode): Isolated `SimulationEngine` and `SimulationNodeRegistry` using immutable saved versions, mock HTTP fixtures, branch tracing, polling lifecycle with cancellation, visual trace overlay, and zero real external side effects.
- **Real execution monitoring** (`/executions`, editor `Runs` mode): Standalone BullMQ worker (`apps/worker`) with dependency resolution, retries, non-blocking delays, cancellation, 64 KB output caps, persisted `ExecutionEvent` history, authenticated Socket.IO `/realtime` streaming with `afterSeq` replay and deduplication, and worker heartbeat health registry.
- **AI workflow generation** (`/ai-builder`): Stateless, provider-independent `POST /api/v1/ai/workflows/generate` pipeline (`Describe → Generate → Review`) creating draft-only proposals validated against canonical node manifests and graph schemas.
- **AI proposal review & graph comparison:** Side-by-side visual graph diff, full-draft replacement confirmation dialog, optimistic concurrency (`expectedRevision`), and conflict recovery.
- **Execution failure diagnosis & repair proposals** (`/executions/:executionId/diagnose`): Read-only `POST /api/v1/ai/executions/:executionId/diagnose` analysis presenting structured evidence, root-cause classification, and human-reviewable repair suggestions.
- **Immutable workflow version history** (`/workflows/:workflowId/versions`, `/version-history`): Snapshot timeline distinguishing draft vs. active vs. latest versions, read-only canvas inspection, backend-authoritative comparison (`GET /api/v1/workflows/:id/versions/compare`), nested config diffs, and sensitive-value redaction.
- **Webhook & scheduled trigger management** (`/integrations?tab=triggers`): Per-workflow webhook CRUD (`POST`/`PUT`, `HMAC_SHA256`/`HEADER_TOKEN`, one-time secret reveal, redacted delivery history), DB-backed cron scheduler (`FOR UPDATE SKIP LOCKED`, 5-field cron, IANA timezone, bounded catch-up), enable/disable, secret rotation, and soft-delete.
- **Integration & node registry discovery** (`/integrations`): Live `GET /api/v1/nodes` manifest browser with category/search filters and transparent static fallback to `@flowforge/node-sdk/manifest`.
- **Application dashboard & monitoring** (`/`): API-driven Overview with Needs Attention, Operational Summary, recent executions, and recently updated workflows.
- **Production containers & CI:** Hardened multi-stage Dockerfiles for `apps/api`, `apps/worker`, and `apps/web` (with `nginx.conf`), loopback-only `docker-compose.yml`, GitHub Actions CI (`.github/workflows/ci.yml`), and architecture/operations/DR documentation under `docs/`.

### Security
- **Authentication & authorization hardening:** Argon2id password hashing, HS256 JWT access tokens with `issuer`/`audience` verification, opaque rotating refresh tokens with token-family reuse detection, HttpOnly/SameSite/Secure cookies (Secure forced in production), CSRF origin middleware, workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`), and production startup refusal on weak/placeholder secrets or wildcard `*` CORS.
- **SSRF protections:** Outbound `http_request` guard blocking private/loopback/CGNAT/link-local/metadata/multicast IPv4 and IPv6 ranges (including mapped/compatible notations and zone IDs), DNS pinning against rebinding, TLS SNI preservation, cross-origin credential header stripping, redirect caps, and response byte caps.
- **Secret encryption & redaction:** AES-256-GCM encryption for webhook signing secrets with zero-downtime keyring rotation (`CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` + operator CLI `secrets:rotate-webhooks`), one-time secret reveal kept strictly in transient React state, and recursive payload/header redaction across logs, deliveries, diffs, and AI prompts.
- **Dependency remediation:** Resolved **10 of 13** baseline production advisories via `@nestjs/swagger` (`11.0.0` → `11.4.8`), `bullmq` (`5.43.0` → `5.81.6`), and scoped compatible overrides (`bullmq>semver: 7.8.6`, `@prisma/config>effect: 3.22.1`), eliminating `lodash@4.17.21`, `js-yaml@4.1.0`, `uuid@9.0.1`, `semver@7.8.5`, and `effect@3.21.0`.
- **CI security audit enforcement:** Replaced non-blocking audit bypass with `scripts/ci-audit.mjs` (fails on any critical or unlisted high production advisory, logs documented exceptions, detects stale exceptions, and reports moderate/low advisories visibly).
- **API metadata:** Updated NestJS Swagger/OpenAPI metadata in `apps/api/src/main.ts` to version `1.0.0` (Swagger remains disabled in production).

### Improved
- **Application-wide performance:** Route-level code splitting (`React.lazy` + `Suspense`) reducing initial JS bundle by **57.8%** (`1,230.06 kB` → `519.18 kB`, `158.34 kB` gzip) and deferring React Flow CSS to canvas routes.
- **Graph rendering optimizations:** `React.memo` on `WorkflowCanvasNode` and `DiffCanvasNode`, cached per-node data references, stabilized callbacks, and `O(1)` dirty short-circuit in `useEditorState`.
- **Error handling & accessibility:** Added `RouteErrorBoundary`, `isAbortError` helper, discreet `correlationId` display in `ErrorState`, circular-safe `JsonViewer` with timer cleanup, keyboard **Skip to main content** link, and mobile tab wrapping fixes.
- **Responsive layouts:** Verified desktop (`1440×900`), tablet (`1024×768`), and mobile (`390×844`) across core routes with zero horizontal overflow.

### Known Limitations
- **Remaining production dependency advisories (3 total: 0 critical, 2 high exceptions, 1 moderate):**
  - `GHSA-mrhx-c7xc-m3w5` (HIGH) — `zod@3.25.76` (direct dependency; patch requires major `zod >=4.6.6` breaking `_def` introspection in `packages/node-sdk/src/manifest.ts` and 26 files; planned for `v1.1.0`).
  - `GHSA-ggr8-5vv4-36mx` (HIGH) — `deepmerge-ts@7.1.5` (CLI/config-time only via `@prisma/config@6.19.3`; patch requires major `deepmerge-ts >=8.0.0`; planned for `v1.1.0`).
  - `GHSA-r9w7-75q6-r884` (MODERATE) — `cron-parser@4.9.0` (via `bullmq@5.81.6`; patch requires major `cron-parser >=5.10.1` / BullMQ 6; unreachable because FlowForge uses its own DB-backed scheduler).
- **Development-only dependency advisories (11 total: 2 critical, 1 high, 7 moderate, 1 low):** Includes **2 critical `tinypool@1.1.1` findings** (`GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`) via `vitest@3.2.7`, `parse5@7.3.0` (`GHSA-wp8c-jm64-5g84`, high) via `jsdom@26.1.0`, `vitest`/`@vitest/mocker`/`glob`/`minimatch` (moderate), and `esbuild@0.27.7` (low). Excluded from production runtime images; see [docs/security/01-threat-model-and-audit.md](./docs/security/01-threat-model-and-audit.md).
- **Credential Vault not implemented:** No API/UI exists to create or resolve `http_request.auth` UUID credential references.
- **No concrete third-party integration providers:** `IntegrationRegistry` is an abstract contract with zero registered providers (outbound calls use `http_request`).
- **No conversational AI refinement endpoint:** AI generation is stateless single-shot only.
- **Repair proposals cannot be applied through the UI:** Self-healing outputs are read-only recommendations.
- **Placeholder routes:** `/simulations` and `/settings` remain unimplemented placeholder screens.
- **Operator infrastructure prerequisites:** TLS termination, external secrets management, private PostgreSQL/Redis networking, off-host backups & restore drills, production monitoring, DNS/domain, and live AI provider credentials remain the operator's responsibility.
