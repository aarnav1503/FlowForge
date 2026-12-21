# 09 — Simulation Engine & Production Isolation

> Status: **Phase 7 Implemented (Backend & Shared Contracts)**  
> Related: [02-system-architecture.md](./02-system-architecture.md), [04-node-execution-contract.md](./04-node-execution-contract.md), [01-api-contracts.md](../api/01-api-contracts.md)

---

## 1. Strict Isolation Guarantees

The simulation engine lives entirely inside `apps/api/src/simulations/` and **never** couples to production execution:

- Separate `SimulationNodeRegistry` and `SimulationEngine` (never invokes `DagExecutionEngine` or `NodeRuntimeRegistry`).
- Imports only browser-safe manifests (`@flowforge/node-sdk/manifest`) and pure side-effect-free evaluators (`@flowforge/node-sdk/evaluators`). Never imports `ssrf-guard.ts`, `core-runtime.ts`, `fetch`, `http`, or BullMQ.
- Never creates `WorkflowExecution`, `NodeExecution`, `ExecutionLog`, or `ExecutionEvent` records.
- Never enqueues jobs onto `workflow-execution` or `workflow-resume`.
- Never activates, calls, or modifies production triggers or webhooks.
- Never resolves production credentials or secrets.
- Unknown/unregistered nodes fail with structured `UNSUPPORTED` (`SIMULATION_NODE_UNSUPPORTED`) rather than falling back to production handlers.

## 2. Persistence & Version Pinning

Dedicated Prisma models (additive migration `20261221172545_add_simulation_models`):

- `SimulationRun` (`simulation_runs`): pinned via composite FK `(workflow_version_id, workflow_id)` -> `workflow_versions(id, workflow_id)`, stores redacted `trigger_input`, `fixtures_summary`, `options`, `trace_events` (bounded), `warnings`, exact node counts, status (`VALIDATING|RUNNING|COMPLETED|FAILED|CANCELLED`), and timing.
- `SimulationNodeResult` (`simulation_node_results`): per-node `execution_order`, `status` (`PENDING|RUNNING|COMPLETED|FAILED|SKIPPED|UNSUPPORTED`), `input_refs`, redacted & `64 KB`-capped `output`, `active_handles`, `selected_branch`, `skip_reason`, `simulated_delay_ms`, `mocked`, and error details.

## 3. Canonical Node Simulation Behavior

| Node | Simulation Behavior |
|---|---|
| `manual_trigger` | Wraps supplied mock `triggerInput` (redacted). |
| `webhook_trigger` | Simulates webhook metadata/payload with redacted headers; no live endpoint or secret check. |
| `http_request` | **Mock fixture required (`nodeId` match).** Never contacts network; missing fixture fails with `SIM_HTTP_MOCK_MISSING`. Honors `failOnHttpError` for simulated `4xx`/`5xx`. |
| `condition` | Reuses pure `evaluateConditionConfig` (zero `eval`). Records `selectedBranch` (`true`/`false`). |
| `transform` | Reuses safe `resolveExpressionValue` + prototype guards. |
| `delay` | Fast-forwards immediately (`simulatedDelayMs` recorded, `SIM_DELAY_FAST_FORWARDED` warning). Zero waiting, zero BullMQ delayed jobs. |
| `merge` | Deterministic `ANY_ACTIVE` / `ALL_ACTIVE` join and `keyed` / `array` / `shallow_merge` outputs. |

## 4. Limits (`SIMULATION_LIMITS`)

- `maxNodes`: 100 | `maxEdges`: 200 | `maxSteps`: 200
- `maxInputBytes`: 128 KB | `maxMockResponseBytes`: 64 KB | `maxTotalFixtureBytes`: 512 KB | `maxNodeOutputBytes`: 64 KB
- `maxRuntimeMs`: 10,000 ms | `maxTraceEvents`: 500
- `maxConcurrentPerWorkspace`: 5 | `maxRunsPerMinutePerUser`: 30

## 5. Retention Policy (Non-Destructive)

Simulation runs are never silently deleted. For high-volume deployments, schedule an explicit archival/pruning job targeting `simulation_runs` older than the configured retention window (e.g. 30–90 days); `simulation_node_results` cascades cleanly per pruned run.
