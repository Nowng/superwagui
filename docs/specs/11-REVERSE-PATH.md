# 11. Reverse Path (code → specs)

## 11.1 Positioning

The Forward path starts from requirements (requirements → design → specs → plan → implement).
The Reverse path is the opposite: **code comes first** — extract facts from existing code, mine EARS spec
candidates, and after human review and confirmation, **hand off back to the same forward lifecycle**.

Both paths share the same Spec Store, the same lifecycle states, and the same gates —
reverse only differs in how a spec is "born"; after confirmation, everything is identical to forward.

## 11.2 Full path overview

```
Existing code
  │  spwg scan <repo>                    # tree-sitter extracts facts (functions/macros/classes + line ranges + digest)
  ▼
.superwagui/facts.json
  │  (host model mining: write EARS candidates from facts, with citation + digest)
  ▼
candidates.json                        # array of SpecCandidateSchema
  │  spwg seed <candidates.json> --store <root> [--repo <repoRoot>]
  ▼
Spec Store
  ├─ citation verification passes → status: under_review   # enters review queue
  └─ citation verification fails → status: unknown        # enters rework pool (never silently dropped)
  │  spwg review list / confirm / reject / rework / supersede   # human review
  ▼
confirmed specs
  │  ── hand-off point (see 11.5) ──
  ▼
normal forward lifecycle (SPEC_BINDING → PLANNING → IMPLEMENTING → … → DONE)
```

## 11.3 Semantics of each step

### `spwg scan <repo> [--out <facts.json>]`

Scans the repo with tree-sitter, extracts function/macro/class facts (file names, line ranges,
digest), and writes them to `<repo>/.superwagui/facts.json` (override with `--out`). Prints a fileCount/factCount/byLanguage/
skipped summary. If the repo doesn't look like a code root, it warns but does not abort (it might be
an empty repo or docs-only).

### mining (the host model's job, not the CLI)

Mining is the process where the agent/model writes EARS candidates from facts: each candidate
includes `id`, `type: "requirement"`, `ears` (one of the five EARS pattern names — `ubiquitous`,
`event`, `state`, `unwanted`, `optional`; the full sentence goes in `statement`), `statement`
(the full EARS sentence — it becomes the spec markdown body), and `sources[]` (pointing to actual
code line ranges + the digest computed by `computeDigest`). `examples/reverse-demo/` bakes in a
demonstration of this step's output.

### `spwg seed <candidates.json> --store <root> [--repo <repoRoot>] [--by <who>]`

Reads in candidates (validated by `SpecCandidateSchema`; invalid → exit 1 with details listed), and uses
`verifyCandidates(candidates, repoRoot)` to verify each citation's digest:

- **verified** → `upsert` as `under_review` (enters review queue)
- **unverified** → `upsert` as `unknown` (enters rework pool)

If the store doesn't exist, it is created with `create:true, sourceRoot:repoRoot` — sourceRoot lets subsequent
`spwg verify --store` verify against the same citation path space. Prints a per-item verdict +
`seed: P/T citation-verified; U under_review, K unknown` summary.

### `spwg review`

- `list [--store <root>] [--status <s>] [--limit <n>]`: by default lists the `under_review`
  queue (id/status/title).
- `confirm <id> --store <root> [--repo <repoRoot>] --by <who> [--note]`:
  `transition(id, 'confirmed')`. When rejected by the lifecycle gate, prints the reason and exits 1
  (`no_sources`/`unverified_sources`/illegal transition). `--repo` lets the gate's citation
  re-verification point to the correct source root.
- `reject <id> --store <root> --by <who> --note <reason>`: note is required (otherwise
  exit 2); transitions to `unknown` (enters rework pool).
- `supersede <id> --from <new-spec.md> --store <root> --by <who>`: for a **confirmed** spec that
  no longer applies (replaced by a new requirement — not merely broken). The old spec retires to
  `superseded` (terminal, still auditable, linked by a `supersedes` edge) and the replacement from
  `<new-spec.md>` is filed as a new `under_review` spec that still needs human confirm. A spec with
  a broken citation is rework (rule 11.4.3), not supersede.

## 11.4 Unknown discipline (core rule)

1. **Never silently drop**: a candidate whose citation verification fails does not disappear — it lands in
   the rework pool with `unknown` status, until it is fixed or dispositioned.
2. **unknown cannot be confirmed**: the lifecycle forbids `unknown → confirmed` (the gate directly
   rejects it, exit 1). The only legal way out is rework.
3. **rework**: after fixing the candidate (correct citation/digest), run `spwg review rework <id>` (or
   re-run `spwg seed` with the corrected candidate) — upsert with the same id moves the status
   `unknown → under_review` (a legal transition), then go through human confirm.
4. **verify covers everything**: `spwg verify --store` verifies the citations of **all** nodes in the store (including
   unknown) — a broken citation in the rework pool will make verify fail, unless it is fixed (or the spec is
   deleted) first. Rejecting only changes status to `unknown`; it does not clear the citation, so the gate still
   fails. This guarantees the rework pool won't be forgotten.

## 11.5 Hand-off point with the forward flow

The Reverse path's output is **confirmed specs**. The hand-off requires three decisions, all recorded
as auditable decision events via `spwg record` (see Phase 5):

1. `spwg record specs --ids <confirmed-ids> --store <root>`
   —binds the confirmed ids into the pipeline session (ids are validated against the store; unknown id
   → exit 1). The gate `specs_bound` is consumed from here.
2. `spwg record plan --file <plan.json> --store <root>`
   —the `spec_ids` in the task plan must all be ids that exist in the store (validatePlanBinding).
   The gate `plan_has_spec_ids` is consumed from here.
3. `spwg validate-plan <plan.json>` —structural check; runs before advance leaves PLANNING.

After that, the behavior of `advance`/`verify` is exactly the same as for a forward project: citations and drift
checks verify mined specs against the same code they were mined from.

Fully runnable demo: `examples/reverse-demo/README.md` (walkthrough + hand-off point +
rework discipline) and `node scripts/phase6-demo.mjs`.

## 11.6 Known limitations

- Mining itself (facts → EARS candidates) is the host model's job; this repo provides
  the schema, validation, and baked-in demo artifacts, but does not include an LLM mining pipeline.
- `spwg review list` only lists id/status/title; for the full EARS body, look at the store directly.
- reject does not delete the spec — it returns to the unknown pool, requiring subsequent rework or manual disposition.