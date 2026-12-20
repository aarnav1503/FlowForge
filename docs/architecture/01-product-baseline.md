# 01 — Product Baseline & Ambiguities Register

> Status: **Phase 0 Proposal (Pending Approval)**  
> Source: `PLAN.md` v0.1.0 (provided in session prompt; not yet committed on disk)  
> Last updated: 2026-12-21

## 1. Repository Inspection Summary

Inspection of `c:\Users\aarna\OneDrive\Documents\Codes\VisualFlow` at Phase 0 start:

- The workspace directory is **empty** (no source files, no `package.json`, no `.git` repository, no `PLAN.md` file on disk).
- No dependencies have been installed and no application code exists yet.
- All Phase 0 documentation below is authored strictly from `PLAN.md` v0.1.0 supplied in the prompt and organized under `docs/` to match `PLAN.md` §15.

## 2. Product Identity & Positioning

- **Working product name:** `FlowForge` (temporary; note workspace folder is `VisualFlow` — see Ambiguity A-01).
- **Product type:** AI-assisted visual workflow automation platform.
- **Core lifecycle:** **Describe -> Design -> Validate -> Simulate -> Execute -> Observe -> Improve**.
- **Positioning:** An intelligent workflow engineering platform where the same canonical workflow definition powers the visual editor, validator, simulator, runtime worker, version diff, and AI proposal system.
- **Non-AI guarantee:** The platform must remain fully usable without AI (manual authoring, validation, simulation, execution, observability, versioning).

## 3. First-Release Scope (In Scope)

1. User authentication and personal workspace (with future-ready `WorkspaceMember` model).
2. Workflow CRUD: create, edit, save (draft + immutable versions), duplicate, and soft-delete.
3. Searchable node palette and `@xyflow/react` visual canvas.
4. Node configuration panel and real-time + backend graph/config validation.
5. Seven initial nodes:
   - Triggers: `manual_trigger`, `webhook_trigger`
   - Data: `set_data`
   - Logic: `condition`
   - Network: `http_request`
   - Flow: `delay`
   - Utility: `log`
6. Backend workflow validation and deterministic queue-based execution engine.
7. Execution history, node-level execution status, structured logs, live updates, cancellation.
8. AI-assisted workflow generation from natural language (reviewable proposals, never silent writes).
9. First-class simulation with mock trigger data and mocked HTTP fixtures (safe by default).
10. AI failure diagnosis linked to sanitized execution traces and reviewable repair patches.
11. Immutable workflow version history, node/edge comparison (visual diff), and restore-as-new-version.
12. Docker Compose local development infrastructure (PostgreSQL + Redis).

## 4. Explicit Non-Goals (Out of Scope for v1)

- Public marketplace or community templates.
- Multi-tenant enterprise administration / SSO / SAML.
- Billing, metering, and subscription management.
- Arbitrary user-supplied JavaScript/Python/shell code execution.
- Distributed multi-region execution or HA enterprise orchestration.
- Mobile applications.
- Large third-party integration catalog beyond core HTTP + initial nodes.
- Fully autonomous production repair (auto-applying AI patches without human approval).
- Git-style workflow branching and merging (deferred until linear versioning + diff are stable).
- Real-time collaborative multi-user canvas editing (CRDT/presence).

## 5. Cross-Cutting Product & Engineering Principles

1. **Single source of truth:** One versioned workflow schema (`packages/workflow-schema`) drives UI, API validation, simulation, runtime, version diff, and AI proposals.
2. **Frontend never executes nodes:** All validation authority and execution happen on the API/Worker.
3. **Immutable execution target:** Every `WorkflowExecution` binds to an immutable `WorkflowVersion` snapshot.
4. **Safe by default:** Simulation mocks external calls and skips production credentials by default. Non-idempotent operations do not auto-retry.
5. **Human-in-the-loop AI:** AI returns structured, schema-validated proposals with explanations; saving/applying requires explicit user approval.
6. **Zero secret leakage:** Credentials never appear in exports, logs, API responses after creation, simulation fixtures, or AI prompts.
7. **Deterministic core:** No LLM calls in ordinary node execution paths.

## 6. Ambiguities, Contradictions & Open Questions Register

Every ambiguity below was identified directly in `PLAN.md` v0.1.0. Proposed defaults are used in Phase 0 docs so specs remain internally consistent; items marked **Decision Needed** must be confirmed before Phase 1+.

| ID | Category | Ambiguity / Contradiction in `PLAN.md` | Proposed Baseline Decision | Status |
|---|---|---|---|---|
| **A-01** | Naming / Repo | Workspace folder is `VisualFlow`, `PLAN.md` uses `FlowForge`, and §15 uses `workflow-platform/`. `PLAN.md` is also missing on disk in the workspace. | Use `FlowForge` as temporary working display name, `@flowforge/*` internal package scope (easy to rename), and confirm whether to save `PLAN.md` + initialize git in Phase 1. | Decision Needed |
| **A-02** | Validation | §4 says "Zod or class-validator, chosen consistently per layer". | **Zod** everywhere (`packages/workflow-schema`, `packages/node-sdk`, API DTO validation pipe, worker runtime, frontend forms). OpenAPI schema derived via Zod-to-OpenAPI helper. | Proposed (ADR-0002) |
| **A-03** | Versioning vs Draft | §6.2 separates `Workflow` (editable) and `WorkflowVersion` (immutable), §13 includes autosave, §14 has `PATCH /workflows/:id` and `POST /workflows/:id/versions`. Unclear whether `execute` runs the draft or only an immutable version. | `Workflow` stores mutable `draftGraph` JSONB (`draftRevision` integer for optimistic concurrency). Executing creates or uses an immutable `WorkflowVersion` (`source = MANUAL_SAVE | AUTO_SNAPSHOT_ON_EXECUTE | RESTORE | AI_REPAIR`). Manual named saves create `WorkflowVersion` rows. | Proposed (ADR-0003) |
| **A-04** | Graph Topology | §8.2 says "cycles where unsupported" without stating if v1 allows loops, multiple triggers, or orphan nodes, or how join nodes behave after `condition`. | v1 strictly requires a **DAG** (no cycles). Executing requires **exactly 1 trigger node** (draft may have 0+ during editing). Orphan/unreachable nodes emit warnings (not execution errors unless disconnected target of invalid edge). Deterministic join rule for `condition` branches documented in `03-workflow-schema.md`. | Proposed (ADR-0003) |
| **A-05** | Expressions | `condition` and `set_data` require dynamic expressions, but §12 forbids arbitrary code execution. No expression grammar is defined. | Safe, zero-`eval` AST-based template interpolation (`{{trigger.body.total}}`, `{{nodes.<id>.output.<path>}}`) and structured comparison operators for `condition`. No arbitrary JS execution. | Proposed (ADR-0004) |
| **A-06** | Auth Mechanism | §14 lists `/auth/register`, `/auth/login`, `/auth/me`, omitting logout/refresh and token transport. | Short-lived JWT access token + opaque rotated refresh token stored hashed in DB (`HttpOnly`, `SameSite=Lax`, `Secure` in prod cookies, with `Authorization: Bearer` also supported for API clients). Add `/auth/refresh` and `/auth/logout`. Password hashing with **Argon2id**. | Proposed (ADR-0005) |
| **A-07** | Workspace Scoping | `Workspace` and `WorkspaceMember` exist in §6.3, but §14 routes lack `:workspaceId`. | Every user gets one default personal workspace on registration. v1 resolves active workspace from authenticated user session (or optional `X-Workspace-Id` header checked against `WorkspaceMember`). Resource lookups always enforce `workspaceId` server-side. | Proposed |
| **A-08** | Missing API Endpoints | §3/§10/§11/§12/§13 require duplicate, version compare/restore, execution list/cancel, simulation retrieval, AI proposal review/apply, credentials CRUD, node catalog, webhook management, and health endpoints that are absent from §14. | Full reconciled v1 endpoint catalog documented in `docs/api/01-api-contracts.md`, clearly marking `PLAN.md` baseline routes vs Phase 0 additions. | Proposed |
| **A-09** | Missing DB Entities | `AIProposal` appears in §6.2 concepts but is missing from §6.3 DB entities. Webhook routing/secrets and refresh sessions also need persistence. | Add `AIProposal`, `WebhookEndpoint` (or trigger binding table), `RefreshSession`, and `ExecutionEvent` (optional? kept minimal — use `ExecutionLog` + `NodeExecution`). `NodeDefinition` remains code-defined in `packages/node-sdk`, served read-only via `GET /nodes`. | Proposed |
| **A-10** | Live-Test Simulation | §5 says simulation skips real external calls "unless the user explicitly enables a controlled live-test mode", while §10 says first-release simulation uses mocked requests with no production credentials. | Defer "controlled live-test mode" out of v1 (or keep behind an explicit non-default disabled flag `allowLiveCalls: false` reserved in schema). In v1, simulation is **strictly mocked** with no real outbound HTTP calls and no credential resolution. | Decision Needed |
| **A-11** | Webhook Security & Target | `/webhooks/:workflowId/:triggerId` in §14 does not specify auth, secret verification, active version selection, sync vs async response, or idempotency window. | Add unguessable `webhookPathToken` or HMAC/header secret verification (configured per webhook), bind to `Workflow.activeVersionId` (must be published/activated), return `202 Accepted` with `executionId` asynchronously, deduplicate via `Idempotency-Key` / delivery ID (24h window). | Proposed |
| **A-12** | Delay Execution | `delay` node duration limits and worker blocking behavior are unspecified. | Non-blocking **BullMQ delayed job** transitioning execution to `WAITING` with `resumeAt` persisted in DB. Baseline limits: min `100ms`, max `24h` in v1 (configurable). Zero worker thread holding during wait. | Proposed (ADR-0003) |
| **A-13** | Workflow `name` in JSON | §6.1 includes `"name"` inside workflow JSON, while `Workflow` entity also needs a searchable `name` column. | Keep canonical graph payload free of mutable display metadata (`schemaVersion`, `nodes`, `edges`, `settings`). Store `name` and `description` as relational columns on `Workflow` and copy into `WorkflowVersion` snapshot metadata. | Proposed |
| **A-14** | Retry Policy | §8.3 warns against auto-retrying non-idempotent ops, without specifying exact defaults per node. | Per-node `idempotencyClass`: `HTTP GET/HEAD/OPTIONS` default safe retry (max 3 attempts, exponential backoff + jitter); `HTTP POST/PUT/PATCH/DELETE` default `maxAttempts: 1` (no retry unless user sets `allowUnsafeRetry: true`). | Proposed |
| **A-15** | Deletion Semantics | Deleting a `Workflow` or `Credential` referenced by history/versions is unspecified. | **Soft-delete** `Workflow` (`deletedAt`) so historical `WorkflowExecution` / `WorkflowVersion` records remain intact. Block deleting a `Credential` while referenced by an active workflow version unless `?force=true` or references are removed. | Proposed |
| **A-16** | Resource & Payload Limits | §8.4 and §12 mandate limits without concrete numbers. | Document concrete configurable baseline limits in `03-workflow-schema.md`, `04-node-execution-contract.md`, and `06-security-baseline.md` (e.g., max 100 nodes, 200 edges, 5 MB HTTP response, 30s default HTTP timeout, 5 redirects, 64 KB serialized node output cap stored in DB). | Decision Needed |
| **A-17** | Realtime Protocol | §4 says "WebSocket gateway" without specifying Socket.IO vs raw WS. | NestJS WebSocket gateway using **Socket.IO** (rooms per `executionId` and `workflowId`, automatic reconnection, auth handshake middleware) paired with REST catch-up endpoints. | Proposed |
| **A-18** | AI Provider & Privacy | No default AI vendor/model or token budget is defined. | Vendor-agnostic `AIProvider` interface in API (`OpenAI`, `Anthropic`, `Gemini`, or `Mock/Disabled` adapter). App boots and runs completely cleanly when no AI API key is configured. | Decision Needed |
| **A-19** | UI Primitives | §4 leaves accessible component library selection to setup time. | Confirm in Phase 1 (recommended: `radix-ui` primitives / `shadcn/ui` style unstyled accessible components + `lucide-react` icons + Tailwind CSS). | Decision Needed |
| **A-20** | Node Execution Environment | Node.js LTS & pnpm versions not pinned. | Recommend Node.js `22 LTS` and `pnpm 10.x` (verified locally before Phase 1). | Decision Needed |
