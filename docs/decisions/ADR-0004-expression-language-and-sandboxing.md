# ADR-0004: Zero-`eval` AST Expression and Template Engine

- **Status:** Proposed (Phase 0)
- **Date:** 2026-12-21

## Context
`set_data`, `condition`, `http_request`, and `log` nodes need dynamic references to trigger and upstream node data, while `PLAN.md` §12 strictly prohibits arbitrary code execution in v1.

## Decision
Implement a small, deterministic, zero-`eval` template tokenizer/resolver (`{{trigger.body.total}}`, `{{nodes.<id>.output.<path>}}`) and a structured rule-tree comparator for `condition` nodes inside `packages/workflow-schema`.
- Never use `eval`, `new Function`, or Node `vm`.
- Explicitly block prototype keys (`__proto__`, `constructor`, `prototype`) and sensitive roots (`credentials`, `secrets`, `process`, `env`).
- Bound nesting depth, string length, and regex safety to prevent DoS/ReDoS.

## Consequences
- **Positive:** Eliminates RCE vector completely; expressions can be statically validated before execution to catch typos and missing upstream node refs; works identically in browser preview, simulator, and worker.
- **Negative:** Complex imperative transformations are intentionally unsupported in v1 (future isolated sandbox phase if required).
