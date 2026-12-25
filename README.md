# FlowForge

Visual workflow automation platform with deterministic DAG execution, isolated simulation, real-time monitoring, immutable version control, webhook/schedule triggers, and human-reviewed AI assistance.

> **Version:** `1.0.0` (release candidate — pending final release tag approval)
> See [CHANGELOG.md](./CHANGELOG.md), [PLAN.md](./PLAN.md), and [docs/README.md](./docs/README.md) for architecture specifications, ADRs, security audits, and operational runbooks.

## Key Differentiator

FlowForge combines a deterministic, SSRF-hardened DAG execution engine with an **isolated mock simulation engine**, **immutable version snapshots with backend-authoritative graph diffing**, and **strictly human-reviewed AI proposals** — AI can draft workflows and diagnose failed runs, but never silently saves, applies, or executes changes.

## Core Capabilities

- **Authentication & Workspaces:** Argon2id password hashing, HS256 JWT access tokens (`issuer`/`audience` checked), opaque rotating refresh tokens with token-family reuse detection, HttpOnly/SameSite/Secure cookies, CSRF origin validation, and workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
- **Workflow Management & Visual Editor:** Full CRUD, optimistic concurrency (`draftRevision` / `expectedRevision`), immutable `WorkflowVersion` snapshots, `@xyflow/react` canvas, undo/redo, debounced autosave, strict DAG/port validation, and 7 canonical node types (`manual_trigger`, `webhook_trigger`, `http_request`, `condition`, `transform`, `delay`, `merge`).
- **Isolated Simulation Engine:** Dedicated `SimulationNodeRegistry` using mock HTTP fixtures and branch tracing with zero real external calls or production queue/execution writes.
- **Deterministic Execution Engine & Monitoring:** Standalone BullMQ worker (`apps/worker`) supporting branching, retries, non-blocking delays, cancellation, 64 KB output caps, SSRF-protected outbound HTTP with DNS pinning, persisted `ExecutionEvent` history, and authenticated Socket.IO `/realtime` streaming with `afterSeq` replay and deduplication.
- **Triggers & Node Discovery:** Per-workflow webhook triggers (`POST`/`PUT`, `HMAC_SHA256`/`HEADER_TOKEN`, AES-256-GCM encrypted signing secrets shown once, redacted delivery logs), DB-backed cron schedule triggers (5-field cron, IANA timezone, bounded catch-up), and node manifest discovery (`GET /api/v1/nodes`).
- **AI Builder & Self-Healing Diagnosis:** Provider-independent stateless workflow generation (`POST /api/v1/ai/workflows/generate`) and read-only execution failure diagnosis (`POST /api/v1/ai/executions/:id/diagnose`) with full-draft replacement confirmation and canonical schema validation.
- **Version History & Graph Diff:** Immutable snapshot timeline and deterministic backend comparison (`GET /api/v1/workflows/:id/versions/compare`) with nested config diffs and sensitive-value redaction.
- **Performance & Reliability:** Route-level code splitting (`React.lazy`), memoized React Flow nodes, `RouteErrorBoundary`, correlation ID surfacing, and keyboard skip-link navigation.

## Architecture & Stack

- **Frontend (`apps/web`):** React 19, TypeScript, Vite, Tailwind CSS, Radix primitives, `@xyflow/react`, Socket.IO client
- **API (`apps/api`):** NestJS 11, Prisma 6.19, PostgreSQL 16, Redis 7, BullMQ 5.81, Socket.IO, Zod 3.25
- **Worker (`apps/worker`):** Standalone Node.js 22 BullMQ consumer & DB-backed cron scheduler (`FOR UPDATE SKIP LOCKED`)
- **Shared Packages (`packages/*`):**
  - `@flowforge/shared` — constants, limits, redaction, cron parser, safe expressions, DTO contracts
  - `@flowforge/workflow-schema` — canonical workflow graph schema `"1.0"` and DAG validator
  - `@flowforge/node-sdk` — dual-export SDK (`/manifest` browser-safe, `/runtime` server-only, `/evaluators` shared pure logic)

## Monorepo Structure

```text
VisualFlow/
├── apps/
│   ├── web/                  # React + Vite SPA (+ hardened Nginx Dockerfile)
│   ├── api/                  # NestJS REST API + Prisma + Socket.IO (/realtime)
│   └── worker/               # Standalone BullMQ execution worker + cron scheduler
├── packages/
│   ├── shared/               # Shared contracts, limits, redaction, cron, expressions
│   ├── workflow-schema/      # Canonical workflow schema v1.0 & DAG validator
│   └── node-sdk/             # Browser-safe /manifest & server-only /runtime node SDK
├── scripts/
│   └── ci-audit.mjs          # Production dependency audit gate with explicit exceptions
├── docs/                     # Architecture, API contracts, ADRs, security & operations
├── .github/workflows/ci.yml  # GitHub Actions CI pipeline
├── docker-compose.yml        # Local PostgreSQL 16 + Redis 7 (loopback-only)
├── .env.example              # Environment variable template (never commit .env)
└── CHANGELOG.md              # v1.0.0 release changelog
```

## Prerequisites

- **Node.js** `22 LTS` (`>= 22.0.0`)
- **pnpm** `10.6.1` (via `corepack enable`)
- **Docker** with Docker Compose (for local PostgreSQL 16 and Redis 7)

## Local Setup & Startup

1. **Install dependencies**
   ```bash
   corepack pnpm install --frozen-lockfile
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Set strong local values for `JWT_ACCESS_SECRET` (>= 32 random chars) and `CREDENTIAL_ENCRYPTION_KEY` (64 hex chars). Never commit `.env`.

3. **Start PostgreSQL and Redis (Docker Compose)**
   ```bash
   corepack pnpm infra:up
   corepack pnpm infra:ps
   ```

4. **Apply database migrations, generate Prisma Client, and build packages**
   ```bash
   corepack pnpm --filter @flowforge/api exec prisma migrate deploy
   corepack pnpm --filter @flowforge/api prisma:generate
   corepack pnpm build:packages
   ```

5. **Start the applications** (in separate terminals)
   ```bash
   corepack pnpm dev:api     # http://localhost:3001/api/v1 (health: /health/live, /health/ready)
   corepack pnpm dev:worker  # http://localhost:3002/health/live & /health/ready
   corepack pnpm dev:web     # http://localhost:5173
   ```

### Optional AI Provider Configuration

AI generation and diagnosis are disabled safely by default (`AI_GENERATION_ENABLED=false`, `AI_PROVIDER=none`). To enable server-side AI features, configure `AI_GENERATION_ENABLED=true`, `AI_PROVIDER` (`openai_compatible` or `anthropic`), `AI_API_KEY`, `AI_MODEL`, and optional `AI_BASE_URL` in `.env` (never in frontend `VITE_*` variables).

## Frontend Routes

| Route | Purpose |
|---|---|
| `/` | Overview dashboard (needs attention, metrics, recent runs & workflows) |
| `/workflows` | Workflow listing, search, status filter, pagination, metadata CRUD |
| `/workflows/:workflowId` | Visual editor (`Design` / `Simulate` / `Runs` modes) |
| `/workflows/:workflowId/versions` | Immutable version history and backend-authoritative graph diff |
| `/integrations` | Per-workflow triggers, node manifest discovery, provider/vault status |
| `/ai-builder` | Natural-language workflow generation & draft change review |
| `/executions` | Global execution monitoring, filtering, and pagination |
| `/executions/:executionId/diagnose` | Execution failure diagnosis & read-only repair review |
| `/version-history` | Workflow selector for version history |
| `/simulations`, `/settings` | Placeholder routes (not yet implemented) |

## Verification & Testing Commands

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm -r typecheck
corepack pnpm lint
corepack pnpm -r test
corepack pnpm -r build
corepack pnpm --filter @flowforge/api prisma:validate
node scripts/ci-audit.mjs
docker compose config --quiet
git diff --check
```

## Security & Known Limitations

- **Dependency Advisories:** Not all advisories are resolved in `1.0.0`. `corepack pnpm audit --prod` reports **3 production advisories** (`0` critical, `2` high documented exceptions: `GHSA-mrhx-c7xc-m3w5` on `zod@3.25.76` and `GHSA-ggr8-5vv4-36mx` on `deepmerge-ts@7.1.5`; `1` moderate: `GHSA-r9w7-75q6-r884` on `cron-parser@4.9.0`). Development-only dependencies also carry **11 advisories** (including 2 critical `tinypool` findings via `vitest@3.2.7`). CI enforces blocking checks on critical and unlisted high production advisories via `scripts/ci-audit.mjs`. Full breakdown: [docs/security/01-threat-model-and-audit.md](./docs/security/01-threat-model-and-audit.md).
- **No Credential Vault:** Encrypted credential storage and connection management endpoints are not implemented (`http_request.auth` UUID references remain read-only/unresolved).
- **No Concrete Third-Party Integration Providers:** `IntegrationRegistry` defines the abstract contract with zero registered external providers; outbound calls use the generic `http_request` node.
- **No Global Trigger Listing:** Triggers are scoped per workflow (`GET /api/v1/workflows/:workflowId/triggers`).
- **Webhook Manifest vs. Triggers API:** The node manifest permits `GET` and `url_secret`, whereas the live Triggers API supports `POST`/`PUT` and `HMAC_SHA256`/`HEADER_TOKEN` only.
- **No Conversational AI Refinement or Auto-Apply Repairs:** AI generation and self-healing diagnosis are stateless and produce human-reviewed proposals only; repair proposals cannot be applied directly through the UI.

## Deployment Prerequisites

No live production deployment has been performed by this repository. Operators must provision TLS termination, external secrets management, private PostgreSQL/Redis networking, off-host backups with restore drills, monitoring/alerting, domain/DNS, and any live AI provider keys. See:

- [docs/operations/01-production-deployment-guide.md](./docs/operations/01-production-deployment-guide.md)
- [docs/operations/02-secrets-and-encryption-lifecycle.md](./docs/operations/02-secrets-and-encryption-lifecycle.md)
- [docs/operations/03-backup-and-disaster-recovery.md](./docs/operations/03-backup-and-disaster-recovery.md)
- [docs/operations/04-operational-runbook.md](./docs/operations/04-operational-runbook.md)

## License

Released under the [MIT License](./LICENSE). Copyright (c) 2026 aarnav1503.
