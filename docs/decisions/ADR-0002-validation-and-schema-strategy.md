# ADR-0002: Zod as Single Canonical Validation Layer

- **Status:** Proposed (Phase 0)
- **Date:** 2026-12-21

## Context
`PLAN.md` §4 left the choice between `Zod` and `class-validator` open. Mixing both creates duplicated schemas and drift between frontend forms, shared `workflow-schema`, NestJS API DTOs, worker validation, and AI structured output validation.

## Decision
Adopt **Zod** consistently across all layers:
- Workflow graph schema, node config schemas, simulation fixtures, and AI proposal schemas live in `packages/workflow-schema` and `packages/node-sdk` as Zod schemas.
- `apps/api` validates incoming REST payloads using a shared NestJS `ZodValidationPipe`.
- `apps/web` reuses the same schemas for client-side advisory validation and form errors.
- `apps/worker` re-validates persisted snapshots and node configs before execution.
- OpenAPI documentation is generated from Zod schemas.

## Consequences
- **Positive:** Zero schema duplication; TypeScript types inferred directly via `z.infer`; seamless browser + Node compatibility; works natively with LLM structured output validation.
- **Negative:** Slightly more setup for NestJS OpenAPI decorators compared to `class-validator`.
