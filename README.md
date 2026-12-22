# FlowForge (VisualFlow Workspace)

Visual workflow automation platform with deterministic DAG execution, isolated simulation, real-time monitoring, immutable version control, webhook/schedule triggers, and human-reviewed AI assistance.

> **Release status:** Phases 0–25 complete (version `0.1.0`, audited for v1.0 release preparation).
> See [PLAN.md](./PLAN.md), [CHANGELOG.md](./CHANGELOG.md), and [docs/README.md](./docs/README.md) for architecture specifications, ADRs, security audits, and operational guides.

## Capabilities

- **Auth & Workspaces:** Argon2id passwords, HS256 JWT access tokens (`issuer`/`audience` verified), opaque rotating refresh tokens with reuse detection, HttpOnly/SameSite/Secure cookies, CSRF origin checks, and workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
- **Workflow Management & Editor:** Full CRUD, optimistic concurrency (`draftRevision`), immutable `WorkflowVersion` snapshots, React Flow canvas (`@xyflow/react`), undo/redo, debounced autosave, strict DAG/port validation, and 7 canonical node types (`manual_trigger`, `webhook_trigger`, `http_request`, `condition`, `transform`, `delay`, `merge`).
- **Isolated Simulation Engine:** Dedicated `SimulationNodeRegistry` with mock HTTP fixtures, branch tracing, and zero real side effects or production queue writes.
- **Deterministic Execution Engine:** Separate BullMQ worker (`apps/worker`) with retry/backoff, non-blocking delays, cancellation, SSRF guard with DNS pinning, 64 KB output caps, persisted `ExecutionEvent` history, and Socket.IO `/realtime` streaming with replay and sequence deduplication.
- **Triggers & Integrations:** Authenticated webhook triggers (`POST`/`PUT`, `HMAC_SHA256`/`HEADER_TOKEN`, AES-256-GCM encrypted secrets shown once, redacted delivery logs), cron schedule triggers (5-field cron + IANA timezone + bounded catch-up), and node manifest discovery (`GET /api/v1/nodes`).
- **AI Builder & Self-Healing:** Provider-independent generation (`POST /api/v1/ai/workflows/generate`) and execution diagnosis (`POST /api/v1/ai/executions/:id/diagnose`). Proposals are strictly draft-only and human-reviewed — never silently applied, saved, or executed.
- **Version History & Visual Diff:** Immutable snapshot browser and backend-authoritative graph diff (`GET /api/v1/workflows/:id/versions/compare`).
- **Performance & Reliability:** Route-level code splitting (`React.lazy`), memoized React Flow nodes, `RouteErrorBoundary`, correlation ID surfacing, and keyboard skip-link navigation.

## Repository Structure

```text
VisualFlow/
├── apps/
│   ├── web/                  # React 19 + TypeScript + Vite + Tailwind + React Flow SPA
│   ├── api/                  # NestJS REST API + Prisma + Redis + Socket.IO (/realtime)
│   └── worker/               # Standalone BullMQ execution runtime + cron scheduler
├── packages/
│   ├── shared/               # Constants, limits, redaction, cron, expressions, DTO contracts
│   ├── workflow-schema/      # Canonical workflow graph schema v1.0 & DAG validator
│   └── node-sdk/             # Dual-export node SDK (/manifest browser-safe, /runtime server-only)
├── docs/                     # Architecture, API contracts, ADRs, security & operations guides
├── .github/workflows/ci.yml  # Automated CI pipeline
├── docker-compose.yml        # Local PostgreSQL 16 + Redis 7 (loopback-only)
├── .env.example              # Environment variable template (never commit .env)
└── CHANGELOG.md              # Phase 0–25 summary changelog
```

## Prerequisites

- **Node.js** `22 LTS` (`>= 22.0.0`)
- **pnpm** `10.6.1` (via `corepack enable`)
- **Docker** with Docker Compose (for local PostgreSQL 16 & Redis 7)

## Local Development Setup

1. **Copy environment template**
   ```bash
   cp .env.example .env
   ```
   Fill in strong local values for `JWT_ACCESS_SECRET` (>= 32 chars) and `CREDENTIAL_ENCRYPTION_KEY` (64 hex chars). Never commit `.env`.

2. **Install dependencies**
   ```bash
   corepack pnpm install
   ```

3. **Start PostgreSQL and Redis**
   ```bash
   corepack pnpm infra:up
   corepack pnpm infra:ps
   ```

4. **Run migrations, generate Prisma client, and build packages**
   ```bash
   corepack pnpm --filter @flowforge/api exec prisma migrate deploy
   corepack pnpm prisma:generate
   corepack pnpm build:packages
   ```

5. **Run the applications** (in separate terminals)
   ```bash
   corepack pnpm dev:api     # http://localhost:3001/api/v1 (health: /health/live, /health/ready)
   corepack pnpm dev:worker  # http://localhost:3002/health/live & /health/ready
   corepack pnpm dev:web     # http://localhost:5173
   ```

## Frontend Routes

| Route | Purpose |
|---|---|
| `/` | Overview dashboard (needs attention, metrics, recent runs & workflows) |
| `/workflows` | Workflow listing, search, status filter, pagination, metadata CRUD |
| `/workflows/:workflowId` | Visual editor (`Design` / `Simulate` / `Runs` modes) |
| `/workflows/:workflowId/versions` | Immutable version history and backend-authoritative graph diff |
| `/integrations` | Trigger management (per workflow), node registry discovery, honest provider/vault status |
| `/ai-builder` | Natural-language workflow proposal builder & draft change review |
| `/executions` | Global execution monitoring, filtering, and pagination |
| `/executions/:executionId/diagnose` | Self-healing execution diagnosis & repair proposal review |
| `/version-history` | Workflow selector for version history |
| `/simulations`, `/settings` | Placeholder views (explicitly labeled as not yet implemented) |

## Verification Commands

```bash
corepack pnpm -r typecheck
corepack pnpm lint
corepack pnpm -r test
corepack pnpm -r build
corepack pnpm --filter @flowforge/api prisma:validate
docker compose config --quiet
git diff --check
```

## Security & Known Limitations

- **No Credential Vault / Third-Party Integration Adapters:** `IntegrationRegistry` is an abstract contract with zero registered external providers (outbound calls use `http_request`). `http_request.auth` UUID credential references cannot yet be created/resolved via API.
- **No Global Trigger Listing:** Triggers are queried per workflow (`GET /api/v1/workflows/:workflowId/triggers`).
- **Webhook Manifest vs. API:** Manifest permits `GET` and `url_secret`, but the live Triggers API supports `POST`/`PUT` and `HMAC_SHA256`/`HEADER_TOKEN` only.
- **No Auto-Apply AI Repairs / Conversational Refinement:** AI generation and self-healing diagnosis are stateless, human-reviewed proposals only.
- **Dependency Advisories:** `corepack pnpm audit --prod` currently reports **3 advisories (0 critical, 2 high documented exceptions, 1 moderate)** — down from 13 after upgrading `@nestjs/swagger` (`11.4.8`), `bullmq` (`5.81.6`), and safe patch/minor overrides (`semver@7.8.6`, `effect@3.22.1`). CI enforces blocking checks on critical and unlisted high advisories via `scripts/ci-audit.mjs`. See [docs/security/01-threat-model-and-audit.md](./docs/security/01-threat-model-and-audit.md).
- **Production Operations:** See [docs/operations/01-production-deployment-guide.md](./docs/operations/01-production-deployment-guide.md), [02-secrets-and-encryption-lifecycle.md](./docs/operations/02-secrets-and-encryption-lifecycle.md), and [03-backup-and-disaster-recovery.md](./docs/operations/03-backup-and-disaster-recovery.md).
