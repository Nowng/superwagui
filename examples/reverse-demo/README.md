# reverse-demo — the reverse-engineering path, end to end

This example shows superwagui's **reverse path**: you already have code, and you
mine requirements out of it instead of writing them first. It then bridges into
the normal forward lifecycle (design → specs → plan → implement → verify).

Run the whole thing:

```sh
node scripts/phase6-demo.mjs   # prints PHASE6 DEMO PASS on success
```

## Fixtures

| File | Role |
| --- | --- |
| `target/` | A tiny JS codebase (4 functions across 3 files) — the "legacy" subject of the reverse pass. |
| `candidates.json` | 4 mined EARS candidates. Three cite real code with baked-in digests; `req.retry.backoff` carries a deliberately wrong digest (`000…`) so citation verification fails for it. |
| `candidates-rework.json` | The corrected `req.retry.backoff` candidate — the rework payload. |
| `plan.json` | 3 tasks binding every confirmed spec id (for `record plan` / `validate-plan`). |

## Manual walkthrough

The demo workspace is a fresh temp dir; `storeRoot` **is** the repo root, so
citation paths resolve the same way in `scan`, `seed`, and `verify`.

```sh
W=$(mktemp -d); cp target/*.js target/package.json "$W"/

# 1. Extract facts from the code.
spwg scan "$W"                                  # scan: 3 file(s), 4 fact(s)

# 2. Mine candidates into a store. Verified → under_review,
#    broken digest → unknown (the rework pool).
spwg seed candidates.json --store "$W" --repo "$W" --by demo
#    seed: 3/4 citation-verified; 3 under_review, 1 unknown  ← broken one

# 3. Review queue: only the verified specs are confirmable.
spwg review list --store "$W"                   # 3 spec(s) in review queue
spwg review confirm req.retry.backoff --store "$W" --by alice
#    exit 1: confirm rejected: transition rejected: illegal_transition
#            (unknown -> confirmed)           ← the lifecycle gate bites

# 4. Confirm the verified specs (a human reviewer signs off).
spwg review confirm req.slugify.ascii    --store "$W" --repo "$W" --by alice
spwg review confirm req.clamp.bounds     --store "$W" --repo "$W" --by alice
spwg review confirm req.retry.predicate  --store "$W" --repo "$W" --by alice

# 5. Rework the broken candidate: a corrected seed re-enters review
#    (unknown → under_review is a legal transition), then confirm it.
spwg seed candidates-rework.json --store "$W" --repo "$W" --by demo
spwg review confirm req.retry.backoff --store "$W" --repo "$W" --by alice

# 6. Junction into the normal lifecycle (cwd = workspace):
cd "$W"
spwg advance CLARIFYING && spwg advance DESIGN_REVIEW
spwg record design --by alice
spwg advance SPEC_BINDING
spwg record specs --ids req.slugify.ascii,req.clamp.bounds,req.retry.predicate,req.retry.backoff --store "$W"
spwg advance PLANNING
spwg record plan --file <repo>/examples/reverse-demo/plan.json --store "$W"
spwg validate-plan <repo>/examples/reverse-demo/plan.json     # validation passed
spwg advance READY_TO_IMPLEMENT && spwg advance IMPLEMENTING

# 7. Verify + report.
spwg verify --test-cmd true --store "$W"       # citations 4/4, drift clean
spwg coverage --store "$W" --facts "$W/facts/facts.json"   # covered 4 / 4
spwg dossier --store "$W" --out "$W/dossier"               # index.html
```

## The junction point

The reverse path produces **confirmed specs**; the forward lifecycle consumes
them. The bridge is exactly three decisions recorded through the store:

1. `record specs --ids …` — binds the confirmed ids into the pipeline session
   (ids are validated against the store).
2. `record plan --file …` — the task plan must reference only known spec ids.
3. `validate-plan` — structural check before advancing past PLANNING.

After that, `advance`/`verify` behave exactly like a forward project: the
citations and drift checks verify the mined specs against the same code they
were mined from.

## Rework discipline

A candidate whose citations fail verification never becomes `under_review`;
it lands in `unknown` and stays there until someone fixes the citation. The
only legal way out of `unknown` is rework (`unknown → under_review`) followed
by a human `confirm` — there is no shortcut that deletes or confirms an
unverified spec, and `spwg verify` keeps every `unknown` node in its citation
sweep until it is resolved.