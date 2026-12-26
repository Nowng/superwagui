---
name: sw-fast-path
description: Record a fast-path decision for very small, minimal-behaviour-impact changes that skip the full spec flow. Use when a change is trivial enough to justify bypassing the normal clarify/design/spec stages — the decision is audited and the usual verification still runs.
---

# sw-fast-path

## When to trigger
- The user asks to make a change that is too small for the full flow (typo fix, comment wording, one-line constant tweak, docs-only edit).
- The agent is tempted to skip stages — instead of silently skipping, decide explicitly whether the fast path applies.

## Criteria (all must hold)
- The change is **very small**: a handful of lines, no new modules, no interface changes.
- **Minimal behavioural impact**: no new/changed public behaviour, no API or data-model change.
- The change does **not** touch files cited by existing specs. If it does, the fast path does not apply — use the normal flow and update the specs.

## Inputs
- `--by <who>` — who authorized the fast path (required, non-empty).
- `--reason "<text>"` — durable justification, at least 10 characters (required).
- `--store <root>` (optional) — a spec store; when given, `--scope <file,file>` becomes required.
- `--scope <file,file>` — repo-root-relative paths of the touched files.

## How to run
```bash
sw fastpath --by alice --reason "comment typo fix in slugify header"
sw fastpath --by alice --reason "docs-only wording tweak" --store ./store --scope docs/notes.md
```
- Exit 2: missing/short `--reason`, empty `--by`, or `--store` without `--scope`.
- Exit 1 with `fastpath refused: ...`: the scope intersects cited spec sources — fall back to the normal flow.

## Outputs
- A durable `fastPaths` record on the pipeline context (survives save/load) **and** a `decision` audit event with `decision: "fastpath"`, `by`, `reason`, `scope`.
- A stdout confirmation line reminding that tests + drift/citation checks still run.

## Failure behavior
- The fast path never skips verification: before finishing, still run `sw verify` (tests + citations + drift gates).
- A refused fast path is not an error to argue with — it means the change intersects spec'd code; do the normal flow instead.

## Hand-off
- After recording, proceed to implement and finish with `sw verify` — the record is for audit, not for gate bypass.