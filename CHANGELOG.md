# Changelog

All notable changes to FlowForge are documented in this file.
Package versions are currently `0.1.0` pending explicit v1.0 release tagging approval.

## [Unreleased — v1.0 Release Preparation] (Phases 0–25)

### Backend, Worker & Infrastructure (Phases 0–11)
- **Phase 0:** Architecture baseline, workflow schema v1.0, DB design, API contracts, node execution contract, ADRs, and security baseline.
- **Phase 1:** pnpm monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `packages/workflow-schema`, `packages/node-sdk`), Docker Compose (PostgreSQL 16 + Redis 7), Prisma setup, env validation, and health/readiness endpoints.
- **Phase 2:** Identity/auth (Argon2id, HS256 JWT with issuer/audience, rotating refresh tokens with reuse detection, HttpOnly/SameSite/Secure cookies, CSRF origin guard), workspaces/RBAC, workflow CRUD with optimistic concurrency, immutable `WorkflowVersion` snapshots, and canonical graph validation.
- **Phase 3:** Registry-driven node system with browser-safe `/manifest` and server-only `/runtime` exports for 7 canonical node types (`manual_trigger`, `webhook_trigger`, `http_request`, `condition`, `transform`, `delay`, `merge`).
- **Phase 4:** Standalone BullMQ DAG execution engine with dependency resolution, branching, retries, timeouts, cancellation, 64 KB output caps, structured logs, and SSRF-protected outbound HTTP client with DNS pinning.
- **Phase 5:** Webhook triggers (HMAC-SHA256 / header token, constant-time verification, replay protection, delivery dedup, AES-256-GCM secret encryption with one-time reveal, redacted delivery history) and DB-backed cron scheduler (`FOR UPDATE SKIP LOCKED`, IANA timezones, bounded catch-up).
- **Phase 6:** Durable `ExecutionEvent` persistence, Redis Pub/Sub fan-out, authenticated Socket.IO `/realtime` gateway with race-safe `afterSeq` replay, and worker heartbeat health registry.
- **Phase 7:** Isolated `SimulationEngine` and `SimulationNodeRegistry` using mock HTTP fixtures and zero side effects or production queue/execution writes.
- **Phase 8:** Provider-independent stateless AI workflow generation (`POST /api/v1/ai/workflows/generate`) with prompt delimiters, prototype-pollution guards, and strict canonical validation.
- **Phase 9:** Self-healing execution failure diagnosis (`POST /api/v1/ai/executions/:executionId/diagnose`) producing read-only evidence-backed repair proposals.
- **Phase 10:** Deterministic workflow version comparison (`GET /api/v1/workflows/:id/versions/compare`), field-level redaction, and safe transactional restore API.
- **Phase 11:** Security hardening (production env checks, key-rotation keyring & CLI tool, loopback-only Compose bindings, `apps/api/Dockerfile`, `apps/worker/Dockerfile`, GitHub Actions CI, threat model, deployment & DR runbooks).

### Frontend Application (Phases 12–24)
- **Phase 12:** React 19 + TypeScript + Vite + Tailwind + Radix design system, collapsible sidebar, mobile drawer, command search (`⌘K`), and accessible base primitives.
- **Phase 13:** API-driven Overview dashboard with Needs Attention, Operational Summary, recent executions, and recently updated workflows.
- **Phase 14:** Workflow management UI (`/workflows`) with debounced search, status filtering, sorting, cursor pagination, metadata edit with `expectedRevision`, and confirmed delete.
- **Phase 15:** Visual workflow editor (`/workflows/:workflowId`) on `@xyflow/react` with node picker, drag/connect/delete, port & cycle validation, undo/redo, debounced autosave, and leave guard.
- **Phase 16:** Dedicated schema-driven forms for all 7 canonical node types, nested condition tree editing, literal type-safe Transform mappings, and unknown-property preservation.
- **Phase 17:** Editor `Simulate` mode with immutable version selection, JSON trigger input, HTTP fixtures, polling lifecycle, cancellation, visual trace overlay, and trace logs drawer.
- **Phase 18:** Global `/executions` page and editor `Runs` mode with Socket.IO live streaming, replay/dedup, reconnect handling, live logs drawer, and confirmed manual execution/cancellation.
- **Phase 19:** AI Workflow Builder (`/ai-builder`) with stateless `Describe → Generate → Review` flow and safe draft creation.
- **Phase 20:** AI proposal visual graph diff, full-draft replacement confirmation, optimistic concurrency conflict handling, and revision sync.
- **Phase 21:** Self-healing diagnosis & read-only repair review UI (`/executions/:executionId/diagnose`).
- **Phase 22:** Immutable version history browser (`/workflows/:workflowId/versions`, `/version-history`) aligned with the authoritative backend compare endpoint.
- **Phase 23:** Triggers & Integrations UI (`/integrations`) with per-workflow webhook/schedule CRUD, one-time secret reveal, redacted delivery history, live `GET /api/v1/nodes` discovery with static fallback, and honest empty provider / unavailable vault states.
- **Phase 24:** Route-level code splitting (initial JS reduced by **57.8%**, `1,230.06 kB` -> `519.18 kB`), `React.memo` & cached node data references on React Flow canvases, `O(1)` dirty short-circuit, `RouteErrorBoundary`, `isAbortError`, `correlationId` rendering, keyboard skip-link, circular-safe `JsonViewer`, and 25/50/100-node canvas tests.

### Final Audit & Release Preparation (Phase 25)
- Updated API OpenAPI/Swagger metadata in `apps/api/src/main.ts` to match current capabilities and version `0.1.0`.
- Added hardened unprivileged `apps/web/Dockerfile` and `apps/web/nginx.conf` for production SPA serving.
- Updated `README.md`, `docs/security/01-threat-model-and-audit.md`, and `docs/operations/01-production-deployment-guide.md` with exact monorepo test counts (250 tests) and exact production dependency audit findings (13 transitive advisories: 0 critical, 7 high, 6 moderate).
