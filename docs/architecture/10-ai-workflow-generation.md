# 10 — AI Workflow Generation

> Status: **Phase 8 Implemented (Stateless Backend & Shared Contracts)**  
> Related: [02-system-architecture.md](./02-system-architecture.md), [03-workflow-schema.md](./03-workflow-schema.md), [04-node-execution-contract.md](./04-node-execution-contract.md), [01-api-contracts.md](../api/01-api-contracts.md)

---

## 1. Purpose & Lifecycle Boundary

Generates **stateless, validated draft workflow proposals** from natural-language descriptions. Generated proposals are **never** automatically saved, published, simulated, or executed.

Expected flow:
`Natural-language description -> AI proposal -> User review/edit -> Explicit save -> Simulation -> Execution`

Self-healing and workflow repair remain out of scope (deferred to later phases).

## 2. Provider Abstraction (`apps/api/src/ai/`)

- Vendor-neutral `AiWorkflowProvider` interface with server-side credentials only.
- Supported adapters: `openai_compatible` (`/chat/completions` with `response_format: { type: "json_object" }`) and `anthropic` (`/v1/messages`).
- Strictly zero tools or function calling enabled on either adapter.
- Timeouts (`AbortController`), bounded retries (`AI_MAX_RETRIES`, default `2`) strictly on retryable errors (`AI_TIMEOUT`, `AI_RATE_LIMITED`, `AI_UNAVAILABLE`), and sanitized error messages (never forwards raw upstream error bodies or credentials).
- Safe startup: when `AI_GENERATION_ENABLED=false`, `AI_PROVIDER=none`, or credentials/model are omitted, the API boots cleanly and returns `503 AI_NOT_CONFIGURED` on generation requests.

## 3. Environment Configuration (`.env.example`)

- `AI_GENERATION_ENABLED` (`false`)
- `AI_PROVIDER` (`none` | `openai_compatible` | `anthropic`)
- `AI_API_KEY` (server-side secret, optional when disabled)
- `AI_MODEL` (required when enabled; no hardcoded model name)
- `AI_BASE_URL` (optional custom endpoint)
- `AI_REQUEST_TIMEOUT_MS` (`30000`)
- `AI_MAX_OUTPUT_TOKENS` (`4096`)
- `AI_MAX_RETRIES` (`2`)
- `AI_RATE_LIMIT_PER_MIN` (`10`)

## 4. Stateless Validation Pipeline

1. Authenticate user, enforce workspace `EDITOR+` access, apply per-user rate limit.
2. Validate request length (`10..4000` chars) and clarification limits via `aiGenerationRequestSchema`.
3. Build locked-down prompt from canonical `NodesService` manifests only; wrap untrusted user input inside `<user_automation_request_json>` tags.
4. Call configured provider via `invokeWithBoundedRetry()`.
5. Parse response strictly as JSON (never `eval`/`Function`).
6. Reject prototype-pollution keys on raw parsed input (`hasUnsafeObjectKeys`).
7. Validate envelope with `aiProviderRawProposalSchema`.
8. Enforce `maxGraphBytes` (`512 KB`), `maxNodes` (`100`), `maxEdges` (`200`), strict DAG, exactly 1 trigger, valid references/ports via canonical `validateWorkflowGraph(..., { mode: "execute" })`.
9. Validate every node config strictly against `NodeManifestRegistry`.
10. Auto-append missing `http_request.config.url` entries into `requiredInputs`.
11. Return `AiWorkflowProposalDto` without writing any database rows. Invalid/unsafe proposals fail with `422 AI_INVALID_PROPOSAL`.

## 5. Testing Strategy

Automated tests use deterministic mock/fake `AiWorkflowProvider` implementations and mocked `fetch` — zero real provider API keys are needed in CI.
