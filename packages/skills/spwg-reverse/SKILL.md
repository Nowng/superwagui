---
name: spwg-reverse
description: Use when the user has an existing codebase and wants to reverse-engineer requirements out of it — scan facts, mine EARS candidates, seed them into a spec store, and drive the review queue until confirmed specs bridge into the normal lifecycle.
---

# spwg-reverse

Reverse-extract an existing codebase into specs: scan → mine → seed → review →
confirm, then hand off back to the normal forward lifecycle. Full documentation
in `docs/specs/11-REVERSE-PATH.md`.

## When to trigger

- The user says "reverse this repo / turn the existing code into specs /
  reverse-engineer the requirements out of this code"
- The pipeline has not started (IDLE) and the working directory contains
  scannable code (the `looksLikeCodeRoot` check of `spwg scan` passes)
- Not applicable: a brand-new project should take the forward path
  (`spwg-using-superwagui`)

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `<repo>` | yes | The code root to reverse (the scan target of `spwg scan`) |
| `--store <root>` | yes | Spec Store path; `spwg seed` creates it automatically when missing (sourceRoot=repo) |
| `--repo <repoRoot>` | recommended | The base for resolving citation paths; required when separated from the store |
| candidates.json | mining output | A `SpecCandidateSchema` array; mining is the host model's job (write EARS + citation + digest from facts) |

## The procedure

```bash
# 1. Extract facts
spwg scan <repo>                          # → <repo>/.superwagui/facts.json

# 2. Mining (the model's job): write candidates.json from facts
#    Each entry: id / type:"requirement" / ears (pattern name: ubiquitous|event|state|unwanted|optional —
#    NOT the full sentence) / statement (the full EARS sentence) / sources[{path,startLine,endLine,digest}]
#    Compute the digest with computeDigest against the actual code — do not guess

# 3. Seed: verified → under_review; unverified → unknown (rework pool)
spwg seed candidates.json --store <root> --repo <repo> --by <who>

# 4. Review queue: human confirmation
spwg review list --store <root>
spwg review confirm <id> --store <root> --repo <repo> --by <reviewer>

# 5. Hand off forward (cwd = workspace)
spwg record specs --ids <confirmed-ids> --store <root>
spwg record plan --file plan.json --store <root>
spwg validate-plan plan.json
# → after this, advance/verify behave exactly as in a forward project
```

> **Performance**: `spwg review confirm` spawns a process per call (~0.4 s each).
> For large batches (100+ specs) prefer the MCP tool `swg_review_submit`
> (in-process), or expect the loop to take several minutes.
>
> **Finding existing specs**: before seeding, use `swg_spec_search`
> (full-text) to check whether a requirement is already recorded; use
> `swg_spec_query` (structured filter) to list the rework pool by status
> (`unknown`).

## Outputs

- `<repo>/.superwagui/facts.json` (scan output)
- Spec nodes in the store: verified → `under_review`, unverified → `unknown`
- The `spwg seed` summary: `seed: P/T citation-verified; U under_review, K unknown`
- After hand-off: specIds/tasks bindings in the pipeline session + auditable
  decision events

## Failure behavior

| Situation | Behavior |
| --- | --- |
| candidates.json does not match the schema | `spwg seed` exit 1 with details; nothing is written to the store |
| A citation digest does not match | The entry lands in `unknown` (never silently dropped); counted in the summary |
| Confirming an `unknown` spec | exit 1: `confirm rejected: transition rejected: illegal_transition (unknown -> confirmed)` |
| Reject without `--note` | exit 2 (reason is required) |
| `record specs --ids` includes an id the store does not have | exit 1, listing the unknown ids |
| The repo does not look like a code root | `spwg scan` warns but does not abort |

## Core discipline

1. **Unknown discipline**: a candidate with a broken citation lands in the
   rework pool; the only way out is rework (fix it, then re-seed →
   `unknown → under_review` → human confirm).
2. **Confirm needs a human**: `--by <who>` is required; the agent does not sign
   off on behalf of a human.
3. **Verify covers everything**: `spwg verify --store` verifies `unknown` nodes
   too — the rework pool is never forgotten; if you cannot clear it, you cannot
   pass verify.
4. **Supersede for dead specs**: when a **confirmed** spec no longer applies
   (replaced by a new requirement — not merely broken), retire it with
   `spwg review supersede <id> --from <new-spec.md> --by <who>`: the old spec
   becomes `superseded` (terminal, still auditable, linked by a `supersedes`
   edge) and the replacement lands `under_review` for human confirm. A spec
   with a broken citation is rework (rule 1), never supersede.