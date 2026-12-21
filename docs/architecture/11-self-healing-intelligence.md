# 11 — Self-Healing Intelligence

> Status: **Phase 9 Implemented (Stateless Diagnosis & Repair Proposals)**  
> Related: [10-ai-workflow-generation.md](./10-ai-workflow-generation.md), [01-api-contracts.md](../api/01-api-contracts.md)

---

## 1. Core Safety Principle

FlowForge **may diagnose failures and recommend structured repairs, but never silently applies, saves, publishes, retries, or executes them.**

Lifecycle:
`Failed execution -> Evidence extraction -> Deterministic classification -> AI diagnosis -> Validated repair proposal -> Human review -> Explicit save via workflow CRUD APIs`

## 2. Components (`apps/api/src/self-healing/`)

- **`ExecutionContextService`:** Loads the immutable `WorkflowVersion` used by the failed/cancelled execution, latest `NodeExecution` failure, bounded upstream node outputs (`maxUpstreamNodes = 12`, `8 KB` cap per output), and bounded logs (`maxLogs = 40`). Recursively redacts secrets, omits PII, and flags missing logs, truncated outputs, and stale workflow versions (`latestVersionNumber > executionVersionNumber`).
- **`classifyFailureDeterministically` (`failure-classifier.ts`):** Maps reliable error/HTTP codes across 14 failure categories (`AUTHENTICATION_ERROR`, `AUTHORIZATION_ERROR`, `RATE_LIMITED`, `REMOTE_SERVER_ERROR`, `TIMEOUT`, `NETWORK_ERROR`, `EXPRESSION_ERROR`, `CONDITION_ERROR`, `DATA_MAPPING_ERROR`, `CONFIGURATION_ERROR`, `INVALID_INPUT`, `DEPENDENCY_FAILURE`, `EXECUTION_INTERRUPTED`, `UNKNOWN`) before AI reasoning runs.
- **`FailureAnalysisService`:** Reuses Phase 8 `AI_WORKFLOW_PROVIDER` + `invokeWithBoundedRetry()`. Wraps all untrusted execution data inside `<untrusted_execution_evidence_json>` tags. Uses qualitative confidence only (`HIGH | MEDIUM | LOW`). Allows `NO_WORKFLOW_REPAIR_RECOMMENDED` and `INSUFFICIENT_EVIDENCE` outcomes.
- **`RepairProposalService`:** Validates proposed repairs strictly against canonical `validateWorkflowGraph(..., { mode: "execute" })`, `NodeManifestRegistry`, graph size/count limits, and checks for undeclared silent mutations/removals of unrelated nodes (`UNDECLARED_NODE_MUTATION`, `UNDECLARED_NODE_REMOVAL`). Auto-surfaces empty `http_request.config.url` values in `requiredInputs`.
- **`SelfHealingService` / `SelfHealingController`:** Exposes `POST /api/v1/ai/executions/:executionId/diagnose` (`EDITOR+`, per-user Redis rate limit). Completely stateless — no database migrations and zero mutations to workflows, versions, or executions.

## 3. Result States

- `REPAIR_PROPOSED` — validated graph repair attached (`repairProposal` populated).
- `NO_WORKFLOW_REPAIR_RECOMMENDED` — e.g. HTTP 401/403/429/5xx, worker interruption (`repairProposal: null`).
- `INSUFFICIENT_EVIDENCE` — diagnostic data too incomplete to safely propose a fix (`repairProposal: null`).
