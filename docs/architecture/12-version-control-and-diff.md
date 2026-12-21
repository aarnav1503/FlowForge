# 12 — Workflow Version Control & Graph Diff Engine

> Status: **Phase 10 Implemented (Backend & Shared Contracts — Zero Migrations Needed)**  
> Related: [03-workflow-schema.md](./03-workflow-schema.md), [05-database-design.md](./05-database-design.md), [01-api-contracts.md](../api/01-api-contracts.md)

---

## 1. Immutable Versioning Guarantees

- Reuses Phase 2's `Workflow` and `WorkflowVersion` models, `FOR UPDATE` row locking, SHA-256 `canonicalizeJson` snapshot hashing, and composite FK `(active_version_id, id)` -> `workflow_versions(id, workflow_id)`.
- Version numbers are strictly monotonically increasing per workflow.
- Historical versions are **never** mutated, rewritten, or deleted.
- Version history cursor pagination orders deterministically by `versionNumber DESC` (using `{ v: versionNumber }` cursor keys so same-millisecond snapshots never skip or duplicate).
- Only safe creator metadata (`{ id, displayName }`) is exposed — never emails, password hashes, or tokens.

## 2. Deterministic Graph Diff Engine (`apps/api/src/workflow-versions/graph-diff.ts`)

Pure, provider-independent, zero-mutation comparison of two immutable `WorkflowVersion` snapshots:

- **Node matching:** by stable `node.id` (sorted ascending). Reports `ADDED`, `REMOVED`, `MODIFIED`, and `UNCHANGED` counts, plus flags for `typeChanged`, `versionChanged`, `positionChanged`, `configChanged`, and `metadataChanged`.
- **Field-level configuration diff:** recursively compares nested objects (ignoring property ordering) and arrays (preserving element order). Distinguishes **absent properties** (`hasBefore: false`) from **explicit `null`** (`hasBefore: true, before: null`).
- **Edge matching:** by stable `edge.id` (sorted ascending). Reports added, removed, and modified edges with field-level property changes (`source`, `target`, `sourceHandle`, `targetHandle`, metadata).
- **Version metadata diff:** compares `snapshotName`, `schemaVersion`, `label`, and `changeDescription` separately from graph differences.
- **Security:** skips prototype-pollution keys (`__proto__`, `constructor`, `prototype`), redacts sensitive fields/values (`[REDACTED]`), bounds snapshot size (`1 MB`), and never mutates input snapshots.

## 3. Safe Restoration Semantics (`POST /api/v1/workflows/:id/versions/:versionId/restore`)

1. Requires `EDITOR+` workspace role and explicit `expectedRevision` (optimistic concurrency).
2. Locks the `workflows` row (`FOR UPDATE`), verifies `draft_revision === expectedRevision` (rejects stale requests with `409 DRAFT_REVISION_CONFLICT`).
3. Verifies the historical version belongs to the exact target workflow (`404` otherwise).
4. Re-validates the snapshot strictly against current `validateWorkflowGraph` + `NodeManifestRegistry` (`422 RESTORE_VALIDATION_FAILED` if invalid/unsupported — never silently rewrites).
5. Creates a **new** immutable `WorkflowVersion` (`versionNumber = latest + 1`, `source = "RESTORE"`, `restoredFromVersionId = source.id`), updates `activeVersionId`, `draftGraph`, `draftRevision`, and `latestVersionNumber` transactionally.
6. Preserves all prior historical versions verbatim and never executes the restored workflow automatically.
