# FlowForge — Phase 0 Documentation Index

This directory contains the Phase 0 architecture baseline derived from `PLAN.md` v0.1.0.  
No application code or dependencies have been created yet.

## Architecture Baseline
1. [01-product-baseline.md](./architecture/01-product-baseline.md) — Scope, non-goals, inspection summary, and 20-item ambiguities/decisions register.
2. [02-system-architecture.md](./architecture/02-system-architecture.md) — System architecture diagram, monorepo boundaries, state machines, and core flows.
3. [03-workflow-schema.md](./architecture/03-workflow-schema.md) — Canonical `v1.0` workflow graph schema, safe expression grammar, validation codes, DAG/branch rules, diff and AI patch schemas.
4. [04-node-execution-contract.md](./architecture/04-node-execution-contract.md) — `NodeDefinition`, `NodeExecutionContext`, error contract, and exact specs for all 7 initial nodes.
5. [05-database-design.md](./architecture/05-database-design.md) — PostgreSQL/Prisma ER diagram, 13 table specs, indexes, constraints, immutability & retention.
6. [06-security-baseline.md](./architecture/06-security-baseline.md) — Threat model, AuthN/AuthZ, credential vault, redaction policy, SSRF defense, AI safety, operational reliability.

## API Contracts
1. [01-api-contracts.md](./api/01-api-contracts.md) — `/api/v1` conventions, error/pagination envelopes, reconciled endpoint catalog, key DTOs, rate limits, webhook & WebSocket contracts.

## Architecture Decision Records (ADRs)
- [ADR Index](./decisions/README.md) (`ADR-0001` through `ADR-0006`)
