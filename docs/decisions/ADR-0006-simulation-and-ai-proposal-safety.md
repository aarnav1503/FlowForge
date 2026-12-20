# ADR-0006: Isolated Mocked Simulation & Human-in-the-Loop AI Proposals

- **Status:** Proposed (Phase 0)
- **Date:** 2026-12-21

## Context
FlowForge differentiates through safe pre-execution simulation and explainable, reviewable AI generation/repair. `PLAN.md` §5 and §10 slightly conflict on whether a "live-test mode" belongs in v1 simulation.

## Decision
1. **Strict mocked simulation in v1:** Simulation runs synchronously in-memory with a `10s` wall-clock cap, uses the shared validator, fast-forwards `delay` nodes, blocks all real outbound HTTP calls, and never decrypts production credentials. Controlled live-test mode is deferred out of v1 (or gated separately later).
2. **Human-in-the-loop AI proposals:** AI providers sit behind a vendor-agnostic `AIProvider` interface with a no-op/disabled mode when unconfigured. All prompts pass through the centralized redactor. Generated workflows and structured repair patches (`WorkflowPatchOp[]`) are persisted as `AIProposal` (`PENDING_REVIEW`), validated against the canonical schema and DAG rules, diffed deterministically by the backend, and applied only via explicit user approval (creating a new `WorkflowVersion`).

## Consequences
- **Positive:** Zero accidental side effects during simulation; AI can never silently corrupt workflows or leak secrets; full audit trail of proposals and human approvals.
- **Negative:** Users wanting to test real external endpoints must run a live execution in v1 (using a test endpoint or workflow).
