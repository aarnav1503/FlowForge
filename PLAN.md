# FlowForge — Master Implementation Plan

> Working product name: **FlowForge** (temporary; validate branding before release)  
> Product type: AI-assisted visual workflow automation platform  
> Document status: Initial architecture and implementation baseline  
> Version: 0.1.0

---

## 1. Product Vision

Build a visual workflow automation platform inspired by tools such as n8n, Make, and Zapier, but differentiated by treating automation as an engineering lifecycle rather than only a canvas for connecting integrations.

Users should be able to:

1. Describe an automation goal in natural language.
2. Generate and edit a visual workflow.
3. Validate and simulate the workflow before running it.
4. Execute it with observable, traceable results.
5. Diagnose failures and review AI-proposed repairs.
6. Version, compare, and restore workflow changes.

The platform must remain useful without AI. Users must be able to create, configure, inspect, and execute workflows manually.

### Product positioning

**An intelligent workflow engineering platform: design, validate, simulate, execute, observe, and improve automations in one place.**

### Differentiation strategy

Do not claim that individual capabilities are unprecedented. AI generation, retries, execution logs, and versioning exist in parts of the automation market. Differentiate through a cohesive, transparent lifecycle:

- AI-generated workflows are editable and explainable, not opaque.
- Simulation is a first-class pre-execution stage.
- Failure diagnosis is connected to execution traces and node inputs/outputs.
- Repairs are proposed as reviewable changes; they are not silently applied.
- Workflow versions and visual diffs are built into the authoring experience.
- The same workflow definition is used by the editor, validator, simulator, and runtime.

---

## 2. Product Principles

1. **Visual-first:** workflow structure is understandable on a canvas.
2. **Safe by default:** simulation and validation precede risky execution.
3. **Human approval:** AI can suggest changes, but consequential changes require user approval.
4. **Observable:** every execution has a status, trace, timestamps, and useful error context.
5. **Deterministic core:** the runtime must not depend on an LLM to decide ordinary node execution.
6. **Extensible:** integrations are implemented through a documented node interface.
7. **Secure:** credentials and secrets never appear in workflow exports, logs, or AI prompts.
8. **Incremental delivery:** each phase ends with a working, testable product.

---

## 3. Initial Scope

### In scope for the first release

- User authentication and personal workspace.
- Workflow create, edit, save, duplicate, and delete.
- Node palette and visual canvas.
- Node configuration and connection validation.
- Core nodes: Manual Trigger, Webhook Trigger, HTTP Request, Condition, Delay, Set Data, and Log.
- Backend workflow validation and execution.
- Execution history, node-level status, and logs.
- AI-assisted workflow generation from a text description.
- Simulation using mock trigger data and mocked external requests.
- AI failure analysis with proposed fixes.
- Workflow version history, comparison, and restore.
- Docker-based local development.

### Out of scope until later

- Marketplace and public community templates.
- Multi-tenant enterprise administration.
- Billing and subscription management.
- Arbitrary user-supplied code execution.
- Distributed multi-region execution.
- Mobile application.
- Large catalogue of third-party integrations.
- Fully autonomous production repair.
- High-availability enterprise deployment.

---

## 4. Recommended Technology Stack

| Area | Technology | Reason |
|---|---|---|
| Frontend | React + TypeScript + Vite | Fast development and strong ecosystem |
| Canvas | `@xyflow/react` | Node-based editor and custom nodes |
| Styling | Tailwind CSS | Consistent UI implementation |
| UI primitives | Accessible component library, selected during setup | Accessible dialogs, menus, forms |
| Backend | NestJS + TypeScript | Modular API and service architecture |
| API style | REST, versioned under `/api/v1` | Straightforward client integration |
| Database | PostgreSQL | Durable relational workflow and execution data |
| ORM | Prisma | Typed database access and migrations |
| Queue | Redis + BullMQ | Background execution and scheduling |
| Realtime | WebSocket gateway | Live execution status |
| Validation | Zod or class-validator, chosen consistently per layer | Runtime input validation |
| Testing | Vitest, Supertest, Playwright | Unit, API, and end-to-end coverage |
| Local infrastructure | Docker Compose | Reproducible PostgreSQL and Redis |
| API documentation | OpenAPI / Swagger | Discoverable API contract |

Use compatible, stable package versions at implementation time. Do not add libraries without a concrete requirement.

---

## 5. High-Level Architecture

```text
┌───────────────────────────────────────────────────────────┐
│                     React Web Application                 │
│                                                           │
│  Workflow Canvas | Node Config | AI Assistant | Executions│
└────────────────────────────┬──────────────────────────────┘
                             │ REST + WebSocket
┌────────────────────────────▼──────────────────────────────┐
│                       NestJS API                           │
│                                                           │
│ Auth | Workspaces | Workflows | Versions | Executions     │
│ Node Registry | Validation | AI Orchestration | Webhooks  │
└──────────────┬───────────────────────┬────────────────────┘
               │                       │
       ┌───────▼────────┐      ┌───────▼────────┐
       │  PostgreSQL    │      │ Redis / BullMQ │
       │ Durable state  │      │ Jobs and queue │
       └────────────────┘      └───────┬────────┘
                                       │
                              ┌────────▼────────┐
                              │ Worker Runtime  │
                              │ Node execution  │
                              │ Retry / timeout │
                              └────────┬────────┘
                                       │
                              ┌────────▼────────┐
                              │ Node Adapters   │
                              │ HTTP, Condition │
                              │ Delay, Set, etc.│
                              └─────────────────┘

         AI Provider ──► AI Orchestration Service
         Simulation ───► Shared Validator + Mock Runtime
```

### Architectural rules

- The frontend must never execute workflow nodes itself.
- The API validates and persists workflow definitions.
- Workers execute persisted, validated workflow versions.
- Execution records refer to an immutable workflow version or snapshot.
- AI returns structured proposals; the backend validates them before saving.
- Simulation must not make real external calls unless the user explicitly enables a controlled live-test mode.
- Credentials are resolved server-side and passed only to the node adapter that needs them.

---

## 6. Core Domain Model

### 6.1 Workflow definition

A workflow is a directed graph made of nodes and edges.

Illustrative structure:

```json
{
  "schemaVersion": "1.0",
  "name": "Notify on successful request",
  "nodes": [
    {
      "id": "trigger_1",
      "type": "manual_trigger",
      "version": 1,
      "position": { "x": 100, "y": 150 },
      "config": {}
    },
    {
      "id": "http_1",
      "type": "http_request",
      "version": 1,
      "position": { "x": 380, "y": 150 },
      "config": {
        "method": "GET",
        "url": "https://example.com/api/status"
      }
    }
  ],
  "edges": [
    {
      "id": "edge_1",
      "source": "trigger_1",
      "sourceHandle": "output",
      "target": "http_1",
      "targetHandle": "input"
    }
  ]
}
```

This is an illustrative contract, not permission to skip schema validation. Define and version the canonical schema before implementing the runtime.

### 6.2 Required concepts

- `Workflow`: editable logical workflow.
- `WorkflowVersion`: immutable saved snapshot.
- `NodeDefinition`: registered node type, ports, config schema, and executor metadata.
- `WorkflowExecution`: one attempt to run a workflow version.
- `NodeExecution`: one node's execution attempt and result metadata.
- `ExecutionLog`: structured log entry.
- `Credential`: encrypted integration secret or reference to a secret provider.
- `AIProposal`: generated workflow or proposed repair awaiting validation/review.
- `SimulationRun`: isolated test run with mocked inputs and side effects.

### 6.3 Initial database entities

At minimum:

- User
- Workspace
- WorkspaceMember (future-ready, even if single-user initially)
- Workflow
- WorkflowVersion
- Credential
- WorkflowExecution
- NodeExecution
- ExecutionLog
- SimulationRun

Use UUID primary keys, timestamps, appropriate foreign keys, and indexes for common queries. Store workflow graph snapshots as JSONB while keeping searchable lifecycle metadata in relational columns.

Never store plaintext credentials.

---

## 7. Node System

Every node type must have a stable identifier and version.

### Node definition contract

A node definition should provide:

- `type` and `version`
- Display name, description, and category
- Input and output port definitions
- Configuration schema
- Validation function
- Execution handler
- Side-effect classification
- Simulation behaviour or mock policy
- Timeout and retry defaults

### Initial node catalogue

| Category | Node | Purpose |
|---|---|---|
| Trigger | Manual Trigger | Start a run from the UI |
| Trigger | Webhook Trigger | Start from an incoming HTTP request |
| Data | Set Data | Create or modify structured data |
| Logic | Condition | Route execution based on an expression |
| Network | HTTP Request | Call an external HTTP endpoint |
| Flow | Delay | Wait for a configured interval |
| Utility | Log | Emit structured execution output |

Do not begin with dozens of nodes. Implement a small number properly and prove that new nodes can be added without changing the engine.

---

## 8. Workflow Execution Engine

### 8.1 Execution lifecycle

```text
QUEUED
  │
  ▼
VALIDATING
  │
  ▼
RUNNING ───────────────┐
  │                    │
  ├──► SUCCEEDED       │
  ├──► FAILED          │
  ├──► CANCELLED       │
  └──► WAITING         │
                       │
              Resume / retry policy
```

Use explicit, documented state transitions. Reject invalid transitions.

### 8.2 Execution requirements

- Validate graph structure before enqueueing.
- Detect missing nodes, invalid ports, and cycles where unsupported.
- Determine eligible nodes based on dependencies.
- Pass outputs to downstream nodes through a defined execution context.
- Persist node status and timestamps.
- Apply per-node timeout limits.
- Apply bounded retries only where configured and safe.
- Support cancellation where practical.
- Prevent duplicate webhook or queue processing with idempotency controls.
- Capture useful error codes and sanitised error messages.
- Keep execution snapshots immutable.

### 8.3 Important safety rule

Retries can repeat side effects. HTTP POST, payment, email, and other non-idempotent operations must not be retried automatically unless the node or destination supports idempotency or the user explicitly accepts the risk.

### 8.4 Execution context

Define a typed context containing:

- Execution ID
- Workflow version ID
- Current node ID
- Trigger input
- Upstream node outputs
- Safe credential resolver
- Abort signal / cancellation context
- Logger
- Simulation flag
- Execution limits

Do not expose internal secrets through this context to arbitrary expressions or AI prompts.

---

## 9. AI Capabilities

AI is an assistant around a deterministic workflow system, not the workflow runtime itself.

### 9.1 Natural-language workflow generation

Input example:

> When a webhook receives an order, check whether the total is above 5000. If it is, send an HTTP request to the review service.

Expected process:

1. Collect the user's goal and missing details.
2. Ask for clarification when necessary.
3. Generate a structured workflow proposal.
4. Validate node types, ports, and configuration.
5. Display the generated graph on the canvas.
6. Explain assumptions and unresolved configuration.
7. Require user review before saving or executing.

### 9.2 AI failure analysis

Provide the model with sanitised information:

- Node type and configuration schema.
- Error category and sanitised message.
- Relevant execution metadata.
- Safe, redacted input/output samples.
- Recent workflow version changes.

AI should return:

- Probable cause.
- Evidence and confidence.
- Suggested correction.
- Potential impact.
- Whether human approval is required.

### 9.3 AI repair workflow

```text
Execution fails
      │
      ▼
Collect and redact diagnostic context
      │
      ▼
AI proposes a structured patch
      │
      ▼
Validate patch against workflow schema
      │
      ▼
Show visual diff and explanation
      │
      ▼
User approves or rejects
      │
      ▼
Create a new workflow version
```

Never silently rewrite a production workflow. Never let an AI-generated patch bypass schema validation, permissions, or execution policy.

### 9.4 AI provider abstraction

Create a provider interface so the application is not tightly coupled to one model vendor. Store API keys securely and never commit them to source control.

---

## 10. Simulation Engine

Simulation should help users understand likely workflow behaviour before real execution.

### First-release simulation features

- Run a workflow with sample trigger data.
- Display node-by-node simulated outputs.
- Mock HTTP requests using user-provided fixtures.
- Mark nodes as simulated rather than executed.
- Detect invalid connections and missing configuration.
- Identify branches that were or were not taken.
- Show warnings for real side effects.
- Produce a simulation report.

### Simulation safety

- No real external side effects by default.
- No production credential use by default.
- Explicit visual indicator that a run is simulated.
- Clear distinction between mocked and genuinely tested behaviour.

Simulation is not a mathematical guarantee that a live workflow will succeed. Network conditions and external services can differ.

---

## 11. Workflow Version Control

### Initial features

- Save named workflow versions.
- Record author and timestamp.
- Add an optional change description.
- Compare two versions.
- Show added, removed, and modified nodes and edges.
- Restore an earlier version by creating a new version from it.

Do not mutate historical versions. Executions must continue to reference the exact version they ran.

Git-like branching and merging can be considered after the basic history and visual diff are stable.

---

## 12. Security and Reliability

Security requirements must be part of the initial architecture.

### Authentication and authorisation

- Hash passwords using a modern password-hashing algorithm.
- Protect API routes with authentication guards.
- Enforce workspace ownership and permissions server-side.
- Validate all request payloads.
- Rate-limit authentication, webhook, and AI endpoints.

### Secrets and sensitive data

- Encrypt credentials at rest using a managed key or securely configured encryption key.
- Never return secret values after creation.
- Redact tokens, passwords, cookies, and authorisation headers from logs.
- Never place credentials in AI prompts.
- Keep `.env` files out of version control.

### HTTP Request node protections

- Block access to localhost, private, link-local, and cloud metadata addresses unless explicitly allowed by a secure administrator policy.
- Revalidate DNS and redirect targets to reduce SSRF risks.
- Apply response-size, timeout, and redirect limits.
- Restrict supported protocols to HTTPS and HTTP where appropriate.
- Do not allow arbitrary file or shell access.

### Runtime isolation

The first release must not support arbitrary shell or user-code execution. If code execution is introduced later, it must run in a separately isolated, resource-limited environment.

### Operational reliability

- Structured logs with correlation IDs.
- Health and readiness endpoints.
- Graceful worker shutdown.
- Bounded queues and execution concurrency.
- Database migrations.
- Backup and restore documentation.
- Tests for permissions and secret redaction.

---

## 13. Frontend Information Architecture

Suggested application routes:

```text
/login
/register
/dashboard
/workflows
/workflows/new
/workflows/:workflowId
/workflows/:workflowId/executions
/executions/:executionId
/credentials
/settings
```

### Main workflow editor layout

- **Top bar:** workflow name, save status, simulate, execute, version history.
- **Left sidebar:** searchable node library grouped by category.
- **Canvas:** pan, zoom, select, connect, multi-select, minimap.
- **Right panel:** selected node configuration and documentation.
- **Bottom panel:** validation messages, simulation output, execution logs.
- **AI assistant:** optional side panel for generating or explaining workflows.

### UX requirements

- Autosave must show clear saving, saved, and error states.
- Unsaved changes must be protected when navigating away.
- Keyboard navigation and accessible controls.
- Empty, loading, error, and success states.
- Destructive actions require confirmation.
- No decorative controls that do not work.

---

## 14. API Surface — Initial Proposal

All routes are versioned under `/api/v1`.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/register` | Register |
| POST | `/auth/login` | Login |
| GET | `/auth/me` | Current user |
| GET | `/workflows` | List workflows |
| POST | `/workflows` | Create workflow |
| GET | `/workflows/:id` | Get workflow |
| PATCH | `/workflows/:id` | Update workflow |
| DELETE | `/workflows/:id` | Delete workflow |
| POST | `/workflows/:id/validate` | Validate graph |
| POST | `/workflows/:id/simulate` | Start simulation |
| POST | `/workflows/:id/execute` | Start execution |
| GET | `/workflows/:id/versions` | List versions |
| POST | `/workflows/:id/versions` | Create version |
| GET | `/executions/:id` | Execution details |
| GET | `/executions/:id/logs` | Execution logs |
| POST | `/ai/generate-workflow` | Generate proposal |
| POST | `/ai/analyse-failure` | Analyse a failure |
| POST | `/webhooks/:workflowId/:triggerId` | Receive webhook |

This is a starting contract. Final request/response DTOs, pagination, error formats, and permission rules must be documented before implementation.

---

## 15. Repository Structure

Use a monorepo for the first release:

```text
workflow-platform/
├── apps/
│   ├── web/                  # React frontend
│   ├── api/                  # NestJS API
│   └── worker/               # Background execution worker
├── packages/
│   ├── workflow-schema/      # Shared workflow types and validation
│   ├── node-sdk/             # Node contracts and helpers
│   └── shared/               # Shared utilities and constants
├── infrastructure/
│   └── docker/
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

Use pnpm workspaces. Keep API, worker, and frontend responsibilities separate even if they share packages.

---

## 16. Development Phases and Acceptance Criteria

### Phase 0 — Product and architecture baseline

Deliverables:

- Product requirements and non-goals.
- Architecture diagram.
- Workflow JSON schema.
- Node execution contract.
- Database entity design.
- API conventions.
- Security baseline.
- Architecture decision records for major choices.

**Exit criteria:** the workflow schema and execution contract are clear enough that frontend and backend can be developed independently.

### Phase 1 — Repository and infrastructure foundation

Deliverables:

- Monorepo setup.
- React application shell.
- NestJS API shell.
- Worker application shell.
- PostgreSQL and Redis Docker Compose services.
- Prisma setup and first migration.
- Environment validation.
- Health endpoints.
- Lint, typecheck, and test commands.

**Exit criteria:** all applications start locally, connect to infrastructure, and pass baseline checks.

### Phase 2 — Workflow schema and CRUD

Deliverables:

- Shared workflow schema package.
- Workflow database models.
- CRUD endpoints.
- Validation endpoint.
- Basic dashboard and workflow list.

**Exit criteria:** a workflow can be created, saved, retrieved, updated, and validated.

### Phase 3 — Visual editor

Deliverables:

- React Flow canvas.
- Node palette.
- Custom node cards.
- Edge connections.
- Node configuration panel.
- Save/load integration.
- Basic keyboard and canvas interactions.

**Exit criteria:** a user can create and persist a connected workflow in the browser.

### Phase 4 — Execution engine

Deliverables:

- Node registry.
- Worker and queue integration.
- Execution state machine.
- Manual trigger.
- Set Data, Condition, HTTP Request, Delay, and Log nodes.
- Node outputs and dependency handling.
- Timeouts, safe retry policy, and execution persistence.

**Exit criteria:** a saved workflow executes on the backend and produces inspectable node-level results.

### Phase 5 — Execution monitoring and webhooks

Deliverables:

- Execution history.
- Execution detail view.
- Live status updates.
- Structured logs.
- Webhook trigger.
- Cancellation and idempotency protections.

**Exit criteria:** users can observe executions and trigger a workflow through a secured webhook.

### Phase 6 — Simulation

Deliverables:

- Simulation mode.
- Sample trigger input.
- Mock HTTP responses.
- Simulated node outputs.
- Validation and side-effect warnings.
- Simulation report.

**Exit criteria:** a user can simulate a workflow without unintentionally performing real external side effects.

### Phase 7 — AI workflow generation

Deliverables:

- AI provider abstraction.
- Natural-language input panel.
- Structured workflow proposal format.
- Schema validation.
- Missing-configuration handling.
- Review and apply UI.

**Exit criteria:** AI can propose a valid workflow graph, explain it, and leave the user in control of applying it.

### Phase 8 — Failure intelligence and repair proposals

Deliverables:

- Sanitised diagnostic context.
- Failure analysis service.
- Structured repair patch format.
- Patch validation.
- Visual diff and approval UI.
- New version creation after approval.

**Exit criteria:** AI can produce a reviewable repair proposal without directly changing a saved workflow.

### Phase 9 — Workflow version control

Deliverables:

- Immutable workflow versions.
- Version history UI.
- Visual node and edge diff.
- Restore by creating a new version.

**Exit criteria:** users can inspect changes and restore an earlier workflow state without rewriting history.

### Phase 10 — Hardening and release

Deliverables:

- Unit, integration, and end-to-end test coverage.
- Security review.
- SSRF and secret-redaction tests.
- Error and empty states.
- Docker deployment instructions.
- CI pipeline.
- README and screenshots.
- Release checklist.

**Exit criteria:** a clean setup can be followed from documentation, critical flows pass automated tests, and known limitations are documented.

---

## 17. Testing Strategy

### Unit tests

- Workflow schema validation.
- Graph validation and dependency resolution.
- Node configuration validation.
- Condition evaluation.
- State transitions.
- Retry and timeout policies.
- Secret redaction.
- AI proposal validation.

### Integration tests

- API and database persistence.
- Queue and worker processing.
- Workflow execution across multiple nodes.
- Webhook trigger handling.
- Simulation with mocked HTTP.
- Version creation and restoration.

### End-to-end tests

1. Register and log in.
2. Create a workflow.
3. Add and connect nodes.
4. Configure and save.
5. Simulate with sample data.
6. Execute a workflow.
7. Inspect execution logs.
8. Generate an AI proposal.
9. Review and apply a proposed change.
10. Compare workflow versions.

Tests must use controlled fixtures and must not call real external services unless explicitly configured for a separate integration test.

---

## 18. Engineering Workflow and Rules for AI Coding Agents

When using an AI coding agent to implement this plan:

1. Work on one phase or explicitly scoped subtask at a time.
2. Inspect the existing repository before changing files.
3. Read relevant source files and existing conventions before implementation.
4. Do not invent API routes, database fields, or library capabilities.
5. Do not rewrite unrelated files.
6. Do not silently change architectural decisions.
7. Do not add dependencies without explaining why they are required.
8. Implement tests alongside functionality.
9. Run lint, typecheck, tests, and build after each meaningful phase.
10. Report exact files created and commands/results.
11. Report failures honestly; never claim an unrun test passed.
12. Do not start or stop unrelated local services.
13. Never expose secrets in logs, screenshots, commits, or generated documentation.
14. Update this plan when an approved architectural decision changes scope.

### Required phase report format

- Phase and task completed.
- Files created or modified.
- Architecture or API decisions made.
- Tests and commands executed.
- Actual results.
- Known limitations.
- Next recommended task.
- Explicit statement of anything not completed.

---

## 19. Immediate Next Actions

Do these in order:

1. Create the repository directory.
2. Save this document as `PLAN.md`.
3. Review and approve the temporary product name and architecture.
4. Ask the coding agent to perform **Phase 0 only**: inspect the plan, identify ambiguities and produce architecture/schema/API design documents. It must not begin full implementation.
5. Review the Phase 0 report.
6. Proceed to Phase 1 only after the architecture baseline is accepted.

### Initial instruction for the coding agent

> Read `PLAN.md` completely. We are beginning Phase 0 only. Inspect the repository and identify any existing files or constraints. Produce the architecture baseline, workflow schema proposal, node execution contract, database design, API conventions, security baseline, and architecture decision records. Do not implement application features, install dependencies, or modify unrelated files. Flag ambiguities and contradictions instead of guessing. At the end, provide a detailed Phase 0 report with files created, decisions made, unresolved questions, and verification performed.

---

## 20. Definition of Success

The first meaningful product release is successful when a user can:

- Build a workflow visually.
- Save and reopen it.
- Validate and simulate it safely.
- Execute it through a backend worker.
- Inspect exactly what happened at each node.
- Ask AI to generate or diagnose a workflow.
- Review and approve AI-proposed changes.
- Compare and restore workflow versions.

The platform's defining experience should be the complete loop:

**Describe → Design → Validate → Simulate → Execute → Observe → Improve.**
