# ADR-0001: Monorepo Layout and Core Technology Stack

- **Status:** Proposed (Phase 0)
- **Date:** 2026-12-21

## Context
FlowForge requires tight contract sharing across the visual editor, HTTP API, background worker, validator, simulator, and node definitions while keeping runtime responsibilities separated.

## Decision
Use a single `pnpm` workspace monorepo containing:
- `apps/web` — React + TypeScript + Vite + Tailwind CSS + `@xyflow/react`
- `apps/api` — NestJS + TypeScript + Prisma (PostgreSQL) + Socket.IO
- `apps/worker` — Standalone Node.js + BullMQ (Redis) + Prisma
- `packages/workflow-schema`, `packages/node-sdk`, `packages/shared`

Use dual package exports on `@flowforge/node-sdk` (`/manifest` browser-safe vs `/runtime` server-only) to prevent Node-only code from leaking into the browser bundle.

## Consequences
- **Positive:** Single canonical schema; atomic refactors across frontend/backend/worker; independent scaling of `api` and `worker`.
- **Negative:** Requires disciplined package boundary enforcement and build ordering.
- **Open item:** Pin exact Node.js (`22 LTS` recommended) and `pnpm` versions, and confirm temporary name `FlowForge` vs `VisualFlow`.
