# 02 — System Architecture Baseline

> Status: **Phase 0 Proposal (Pending Approval)**  
> Related: [01-product-baseline.md](./01-product-baseline.md), [03-workflow-schema.md](./03-workflow-schema.md), [04-node-execution-contract.md](./04-node-execution-contract.md)

## 1. High-Level Architecture

```mermaid
flowchart TB
    subgraph Client["apps/web — React + Vite + @xyflow/react"]
        UI["Workflow Canvas & Inspector"]
        SimUI["Simulation & Diff Viewer"]
        ObsUI["Executions & Live Logs"]
        AIUI["AI Assistant Panel"]
    end

    subgraph API["apps/api — NestJS REST + WebSocket Gateway (/api/v1)"]
        Auth["Auth & Workspace Guard"]
        WF["Workflows & Versions Module"]
        Val["Graph & Config Validator"]
        ExecAPI["Executions & Simulations API"]
        WH["Webhook Ingestion Controller"]
        Cred["Credentials Vault Service"]
        AISvc["AI Orchestration & Redaction"]
        WS["Realtime Gateway (Socket.IO)"]
    end

    subgraph Worker["apps/worker — Headless Node.js Runtime"]
        Consumer["BullMQ Consumers"]
        Engine["DAG Execution Engine"]
        Registry["Node Registry"]
        Adapters["Node Adapters\n(Manual, Webhook, Set, Condition,\nHTTP, Delay, Log)"]
        SSRF["Hardened HTTP Client\n(SSRF Guard)"]
    end

    subgraph Infra["Infrastructure (Docker Compose in Dev)"]
        PG[("PostgreSQL\n(Prisma ORM)")]
        Redis[("Redis\n(BullMQ + Pub/Sub + Cancel Flags)")]
    end

    LLM["External AI Provider\n(Pluggable Adapter)"]

    Client -- "HTTPS REST (JSON)" --> API
    Client <-- "WSS (Socket.IO)" --> WS

    API --> PG
    API --> Redis
    API -- "Sanitized Context Only" --> LLM

    Redis -- "Jobs / Delayed Jobs" --> Consumer
    Consumer --> Engine
    Engine --> Registry
    Registry --> Adapters
    Adapters --> SSRF
    Engine --> PG
    Engine -- "Events / Pub/Sub" --> Redis
    Redis -- "Status Fan-out" --> WS
```

## 2. Monorepo Package Boundaries

```text
VisualFlow/
├── apps/
│   ├── web/                    # React 19/18 + TypeScript + Vite + Tailwind + @xyflow/react
│   ├── api/                    # NestJS HTTP API (/api/v1), WebSocket Gateway, AI Orchestration
│   └── worker/                 # Standalone BullMQ execution worker (no HTTP listener except health)
├── packages/
│   ├── workflow-schema/        # Canonical Zod schemas, TS types, graph validator, diff helpers, safe expression AST
│   ├── node-sdk/               # NodeDefinition interface, NodeExecutionContext, base error types, redaction helpers, built-in node specs
│   └── shared/                 # Shared constants, limits, correlation ID helpers, logger config
├── infrastructure/
│   └── docker/                 # Dockerfiles & local compose config
├── docs/
│   ├── architecture/
│   ├── api/
│   └── decisions/
├── docker-compose.yml
├── .env.example
├── .gitignore
├── package.json
├── pnpm-workspace.yaml
└── PLAN.md
```

### Dependency Rules (Strict DAG)

- `packages/shared` -> no internal workspace dependencies.
- `packages/workflow-schema` -> depends only on `packages/shared` and `zod`.
- `packages/node-sdk` -> depends on `packages/workflow-schema` and `packages/shared`.
- `apps/web` -> may import `packages/workflow-schema` (types, schemas, client-side advisory validation, diff renderer) and `packages/node-sdk` **metadata/manifest only** (never execution handlers, credential resolvers, or Node-only HTTP/crypto code).
- `apps/api` -> may import all three packages (node metadata + schemas + validation + simulation runner using pure mock adapters).
- `apps/worker` -> may import all three packages (full node adapters + execution engine + DB/Redis clients).
- Apps never import directly from another app.

> **Browser bundle safety:** `packages/node-sdk` must expose separate subpath exports (`@flowforge/node-sdk/manifest` for browser-safe metadata/config schemas vs `@flowforge/node-sdk/runtime` for server-only execution handlers).

## 3. Component Responsibilities

| Component | Owns | Must NOT Own |
|---|---|---|
| `apps/web` | Visual editing, client-side instant validation feedback, diff UI, simulation/execution inspection, AI proposal review | Node execution, credential decryption, authoritative validation, direct LLM calls |
| `apps/api` | AuthN/AuthZ, workspace scoping, CRUD, version creation/diff, authoritative graph validation, enqueueing executions, simulation orchestration, webhook ingestion & idempotency, credential encryption/management, AI prompt redaction & proposal validation, WS fan-out | Long-running workflow execution, blocking on `delay` nodes, holding live HTTP node calls inside API request threads |
| `apps/worker` | Consuming BullMQ jobs, loading immutable `WorkflowVersion` snapshots, evaluating DAG dependencies, running node adapters with timeouts/retries/abort signals, resolving credentials just-in-time in memory, writing execution/node/log records, publishing realtime events, handling `delay` via BullMQ delayed jobs | Serving user auth APIs, mutating workflow definitions, calling LLMs |
| `PostgreSQL` | Durable source of truth for users, workspaces, workflows, immutable versions, encrypted credentials, webhook bindings, executions, node runs, logs, simulations, AI proposals | Job queuing, ephemeral pub/sub, plaintext secrets |
| `Redis` | BullMQ queues (`workflow-execution`, `workflow-resume`), delayed jobs for `delay`, execution cancellation flags (`exec:cancel:<id>`), idempotency keys (short TTL backup to DB unique constraint), WS pub/sub event bus, rate limiting counters | Long-term durable audit history |

## 4. Core End-to-End Flows

### 4.1 Execution Lifecycle State Machine *(Phase 4 Implemented)*

> **Phase 4 Enum Alignment:** Execution states are **`QUEUED`, `RUNNING`, `WAITING`, `COMPLETED`, `FAILED`, `CANCELLED`** (replacing draft `SUCCEEDED`/`VALIDATING`/`CANCEL_REQUESTED`; cancellation requests are tracked via `cancel_requested_at` + Redis cancel flag). Node states are **`PENDING`, `RUNNING`, `WAITING`, `COMPLETED`, `FAILED`, `SKIPPED`, `CANCELLED`**.

```mermaid
stateDiagram-v2
    [*] --> QUEUED: Auto-snapshot & enqueued
    QUEUED --> RUNNING: Worker claims job
    QUEUED --> CANCELLED: Cancelled before claim
    QUEUED --> FAILED: Enqueue/validation failure
    RUNNING --> WAITING: Delay node scheduled (BullMQ)
    WAITING --> RUNNING: Delayed resume job
    WAITING --> CANCELLED: Cancelled while waiting
    RUNNING --> COMPLETED: All reachable nodes finished
    RUNNING --> FAILED: Node error (retries exhausted)
    RUNNING --> CANCELLED: Cooperative cancel flag observed
    COMPLETED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

#### Explicit State Transition Table

| From | Allowed To | Trigger / Actor |
|---|---|---|
| `QUEUED` | `VALIDATING`, `CANCELLED` | Worker claim / User cancel API |
| `VALIDATING` | `RUNNING`, `FAILED`, `CANCELLED` | Validation pass / failure / cancel |
| `RUNNING` | `WAITING`, `CANCEL_REQUESTED`, `SUCCEEDED`, `FAILED` | Delay node / User cancel / DAG complete / Unhandled node error |
| `WAITING` | `RUNNING`, `CANCELLED` | BullMQ delayed resume / User cancel |
| `CANCEL_REQUESTED` | `CANCELLED`, `FAILED`, `SUCCEEDED` | Cooperative abort complete (or terminal race if node finished simultaneously) |
| `SUCCEEDED`, `FAILED`, `CANCELLED` | *(none — terminal)* | Reject any further transition with `INVALID_STATE_TRANSITION` |

**Concurrency invariant:** State transitions in PostgreSQL MUST use conditional updates (`WHERE id = $1 AND status = $expected`) or transactional row locking to prevent double-execution or race conditions between cancellation and completion.

### 4.2 Node Execution State Machine

```text
PENDING -> QUEUED -> RUNNING -> SUCCEEDED
                          │
                          ├──► RETRY_SCHEDULED -> RUNNING (up to maxAttempts)
                          ├──► WAITING -> SUCCEEDED (delay node resumed)
                          ├──► FAILED
                          └──► CANCELLED
PENDING -> SKIPPED (branch not taken by Condition node)
```

Note: Each attempt is tracked by `attempt` (1-indexed integer) inside `NodeExecution` (unique on `(executionId, nodeId, attempt)`), providing a complete audit trail of retries.

### 4.3 Simulation Flow

1. Client calls `POST /api/v1/workflows/:id/simulate` with `triggerInput`, optional `versionId` (defaults to current `draftGraph`), and `httpFixtures` (keyed by `nodeId` or URL/method pattern).
2. API loads the graph and validates it using the **exact same validator** used for live execution.
3. API executes the DAG **synchronously inside a bounded, in-memory Simulation Runner** (no real outbound HTTP, no credential decryption, `delay` nodes fast-forwarded with `simulatedDelayMs` recorded instead of sleeping, `isSimulation = true`).
   - Hard wall-clock limit for simulation: e.g., `10s`.
   - Zero side effects on external systems.
4. API records a `SimulationRun` row containing summary status, warnings (side-effect warnings, missing config warnings, unmocked HTTP warnings), branch trace, and per-node simulated outputs.
5. API returns the simulation report (or `200`/`201` with `simulationRun`).

### 4.4 AI Generation & Failure Repair Flow

```mermaid
sequenceDiagram
    participant U as User (Web)
    participant A as API (AI Orchestrator)
    participant R as Redaction Service
    participant V as Workflow Validator
    participant P as AI Provider
    participant D as PostgreSQL

    U->>A: POST /ai/analyse-failure { executionId }
    A->>D: Load execution, node runs, logs, version diff
    A->>R: Strip credentials, auth headers, tokens, PII patterns
    R-->>A: Sanitized diagnostic bundle
    A->>P: Structured completion request
    P-->>A: JSON analysis + optional repair patch
    A->>V: Validate patch against canonical workflow schema + DAG rules
    V-->>A: Validation report (errors/warnings)
    A->>D: Save AIProposal (status = PENDING_REVIEW)
    A-->>U: Return analysis, diff, validation warnings, proposalId
    U->>A: POST /ai/proposals/:id/approve (optional edits)
    A->>D: Re-validate & create new WorkflowVersion (source = AI_REPAIR)
    A-->>U: Updated workflow & new version
```

### 4.5 Realtime Event Flow

1. Worker writes state transition to PostgreSQL **first** (durable truth).
2. Worker publishes a compact event envelope to Redis channel `flowforge:events` with a monotonic `sequence` counter per execution.
3. API's WebSocket adapter subscribes to Redis and broadcasts to authorized Socket.IO rooms (`execution:<id>`, `workflow:<id>`).
4. Clients that miss events on disconnect reconcile by fetching `GET /api/v1/executions/:id` and `GET /api/v1/executions/:id/logs?afterSeq=<n>`.

## 5. Failure Modes & Resilience Baseline

| Failure Mode | Mitigation |
|---|---|
| Worker crash mid-node | BullMQ stalled-job detection + lock timeout; execution records include `workerId` & `lockedAt`. Non-idempotent nodes marked `FAILED` with `WORKER_INTERRUPTED` instead of blindly re-running. |
| Redis restart / temporary unavailability | API returns `503` on enqueue if Redis is unavailable (no silent drop). PostgreSQL keeps durable state; readiness probe reports Redis status. |
| API crash after DB write, before BullMQ enqueue | Transactional outbox pattern or explicit status reconciliation (`QUEUED` rows without `queueJobId` older than threshold can be detected/retried by a lightweight sweeper in later hardening). |
| Slow or hanging external HTTP endpoint | Per-node `AbortController` timeout + max response size + DNS/redirect SSRF re-validation. |
| Runaway execution or huge fan-out | Max node count (`100`), max steps per run (`200`), bounded worker concurrency (default `5`), global execution wall-clock timeout (default `5m` excluding `WAITING` delay). |
| Duplicate webhook delivery | DB unique constraint on `(webhookEndpointId, idempotencyKey)` within configured dedup window + returns original `executionId` with `200`/`202` deduplicated flag. |
