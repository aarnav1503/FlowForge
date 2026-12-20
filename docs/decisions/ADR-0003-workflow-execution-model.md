# ADR-0003: Immutable Versions, DAG Execution Engine, and Non-Blocking Delays

- **Status:** Proposed (Phase 0)
- **Date:** 2026-12-21

## Context
`PLAN.md` requires autosave, immutable execution history, version comparison/restore, branching conditions, and a `delay` node without clarifying draft-vs-version coupling, cycle handling, or long-wait execution mechanics.

## Decision
1. **Draft vs Immutable Version:** `Workflow.draftGraph` holds mutable edits with `draftRevision` optimistic locking. `WorkflowVersion` rows are strictly append-only. Executing a draft creates an immutable `AUTO_SNAPSHOT_ON_EXECUTE` version first; webhooks target `Workflow.activeVersionId`.
2. **Strict DAG in v1:** Cycles are rejected; executable workflows require exactly 1 trigger node; `condition` activates either `"true"` or `"false"` handle and propagates `INACTIVE` / `SKIPPED` deterministically using `joinPolicy` (`"ANY_ACTIVE"` default).
3. **Non-blocking Delay:** The `delay` node returns `{ status: "waiting", resumeAfterMs }`. The worker transitions the execution to `WAITING`, persists `resume_at`, and schedules a **BullMQ delayed job**, releasing worker concurrency immediately.
4. **Safe Retries:** Non-idempotent operations (`HTTP POST/PUT/PATCH/DELETE`) default to `maxAttempts: 1` unless `allowUnsafeRetry: true` is explicitly set.

## Consequences
- **Positive:** Reproducible audits; crashes/restarts do not lose waiting delays; no duplicate side effects by default; predictable join semantics.
- **Negative:** Loops/iteration nodes are deferred past v1.
