---
name: spwg-plan-with-specs
description: A planning skill that forces every task to bind spec_ids. Use when the pipeline enters PLANNING after spwg-bind-design-to-specs produced spec_ids[].
---

# spwg-plan-with-specs

Produce an implementation plan matching superwagui's `TaskBinding` shape: every
task must bind at least one spec id, and the citations must come from the bind
phase's output.

## When to trigger
- The pipeline enters `PLANNING` (the `specs_bound` gate has passed).
- `spwg-bind-design-to-specs` has produced `spec_ids[]` and planning must proceed
  from it.

## Inputs
- The Design (approved).
- `spec_ids[]` (from the output of `spwg-bind-design-to-specs`).

## How to run

1. Produce the plan body: decompose the approved Design into small, verifiable
   tasks (RED→GREEN sized, each with an explicit `verification` command),
   following the task format in `docs/specs/03-CORE-WORKFLOW.md` (Stage 4).
2. Every task must be in `TaskBinding` shape (docs/specs/05 §5.2):
   ```json
   {
     "task_id": "T1",
     "title": "...",
     "files": ["packages/.../src/x.ts"],
     "spec_ids": ["auth.login.session-created"],
     "verification": "pnpm test"
   }
   ```
3. `spec_ids` may only reference ids produced in the bind phase. It may
   reference specs that are **not yet `confirmed`** (`generated`/`under_review`
   are legal states, forward path rule, docs/specs/05 §5.8.0.3) — citations are
   added only after implementation is complete, and the store then moves the
   spec to `confirmed`.
4. **Hard-track validation (do not skip)**: save the tasks array as JSON (e.g.
   `/tmp/spwg-plan.json`), run:
   ```bash
   pi spwg validate-plan /tmp/spwg-plan.json
   ```
   Only complete on exit 0; on exit 1 fix every finding (missing spec_ids,
   unknown id references, empty plan) and re-run.

## Outputs
- The plan (tasks array; each task carries
  `task_id`/`title`/`files`/`spec_ids`/`verification`).
- The `validate-plan` validation report (pass/fail + messages).

## Failure behavior
- Missing `spec_ids` or referencing an unknown id → `validate-plan` exit 1; fix
  each finding and re-run. **Do not** produce tasks without spec_ids, and do not
  pretend validation passed.
- The bind phase produced no `spec_ids[]` → go back and run
  `spwg-bind-design-to-specs` first; do not invent spec ids out of thin air.

## Hand-off
Hand the plan to the subsequent IMPLEMENTING phase; gate semantics in
`docs/specs/06-AUTOMATION-AND-HOOKS.md`; the `plan_has_spec_ids` gate for
`READY_TO_IMPLEMENT` shares the same validation logic as this skill
(`validatePlanBinding`).