# FlowForge (VisualFlow Workspace)

AI-assisted visual workflow automation platform.

> **Current status:** Phase 1 — Repository & Infrastructure Foundation complete.  
> See [PLAN.md](./PLAN.md) and [docs/README.md](./docs/README.md) for architecture specifications and roadmap.

## Repository Structure

```text
VisualFlow/
├── apps/
│   ├── web/                  # React + TypeScript + Vite + Tailwind + shadcn/ui shell
│   ├── api/                  # NestJS REST API shell + Prisma + Redis + health endpoints
│   └── worker/               # Standalone BullMQ + Redis worker shell + health endpoint
├── packages/
│   ├── shared/               # Shared constants, limits, and Zod env validation helper
│   ├── workflow-schema/      # Canonical workflow schema v1.0 baseline types/schemas
│   └── node-sdk/             # Dual-export node SDK (/manifest browser-safe, /runtime server-only)
├── infrastructure/docker/    # Local Docker infrastructure notes
├── docs/                     # Phase 0 architecture, API contracts, and ADRs
├── docker-compose.yml        # PostgreSQL 16 + Redis 7
├── .env.example              # Environment variable template
└── PLAN.md                   # Master implementation plan
```

## Prerequisites

- **Node.js** `22 LTS` (or `>= 22.0.0`)
- **pnpm** `10.x` (e.g., via `corepack enable` or standalone install)
- **Docker Desktop / Docker Engine** with Docker Compose

## Local Development Setup

1. **Create local environment file**
   ```bash
   cp .env.example .env
   ```

2. **Install dependencies**
   ```bash
   pnpm install
   ```

3. **Start PostgreSQL and Redis**
   ```bash
   pnpm infra:up
   pnpm infra:ps
   ```

4. **Generate Prisma client & build shared packages**
   ```bash
   pnpm prisma:generate
   pnpm build:packages
   ```

5. **Run the applications** (in separate terminals)
   ```bash
   pnpm dev:api     # http://localhost:3001/api/v1/health/live & /health/ready
   pnpm dev:worker  # http://localhost:3002/health/live & /health/ready
   pnpm dev:web     # http://localhost:5173
   ```

## Baseline Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm prisma:validate
```
