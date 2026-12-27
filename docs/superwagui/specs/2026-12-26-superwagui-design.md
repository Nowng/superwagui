# superwagui Design — Orchestration Layer over superpowers + wagui

> **Historical document.** This is the original v1.0 design (2026-12-26). Names and
> locations have since changed — MCP tools `wg_*` → `swg_*`, skills `sw-*` → `spwg-*`,
> and the state machine / gates / verification moved to `packages/app-service`. See
> `CHANGELOG.md` and the v1.1 / v1.2 designs for the current state.

Date: 2026-12-26
Status: Approved in conversation (approach C chosen by human partner, m00208)
Source specs: `docs/specs/00-README.md`–`docs/specs/10-CODING-AGENT-INSTRUCTIONS.md` (this repo); upstream reference trees under `repo/superpowers`, `repo/wagui` (reference only, never committed).

## Intent and why

superwagui integrates two MIT-licensed tools into one enforced, spec-driven AI
development system:

- **superpowers** (obra/superpowers): process-discipline skills (brainstorming,
  writing-plans, TDD, subagent-driven-development, code review, git worktrees,
  finishing-a-branch) plus SessionStart hook bootstrap.
- **wagui** (Nowng/wagui): spec truthfulness machinery — Spec Store
  (SQLite + Markdown), citation digests, drift detection, coverage, 16 `wg_*`
  MCP tools, `wg-*` skills.

Goal: the agent walks the whole loop (clarify → design → spec binding → plan →
TDD implement → verify → review → finish) with almost no human prompting, and
cannot claim "done" while drift or broken citations exist. The Spec Store is the
single source of truth; every implementation task links to at least one spec.

## Goals / non-goals

Goals (from `docs/specs/01-VISION-AND-GOALS.md`): G1 process enforcement, G2 spec fidelity, G3 single
source of truth, G4 high automation (L2+L3 minimum), G5 composable integration
(wrap, don't rewrite).

Non-goals: supporting every harness up front (pi first, Claude Code second);
forking/rewriting upstream repos; a UI; replacing human decision authority
(design approval, major architecture choices stay human).

## The core design decision: two layers, wagui untouched (approach C)

The ideas docs proposed spec lifecycle states (`proposed / implemented /
drifted / deprecated / rejected`) that do not exist in wagui's real state
machine (`repo/wagui/packages/core/src/store/state-machine.ts`):

```
LEGAL_TRANSITIONS = {
  generated:    [under_review, unknown, deleted],
  under_review: [confirmed, generated, unknown, deleted],
  confirmed:    [superseded, under_review],
  unknown:      [under_review, deleted],
  superseded:   [], deleted: [],
}
```

`confirmed` is gated: all sources must be citation-verified (file exists, digest
matches). This collides with the forward path (design first, code later): at
SPEC_BINDING time there is no code to cite.

**Decision (human-approved):** do NOT modify wagui's state machine or gates.
Split responsibilities:

- **Store layer** — wagui as-is. Statuses: `generated / under_review /
  confirmed / superseded / deleted / unknown`. Drift stays a *report*
  (`wg_check_drift`), never a status. The wagui iron rules are respected:
  mined/design specs enter `under_review` (or `generated`); `confirmed` only
  after real code citations exist and verify.
- **Orchestration layer (new, `packages/orchestration`)** — owns the pipeline
  state machine and a *development-view spec maturity* track per bound spec:
  `bound_from_design → cited_in_code → verified`. This is where
  "proposed/implemented/drifted" semantics live, expressed as pipeline facts,
  not store statuses. Also owns task→spec_ids bindings and gate state.

Rejected alternatives: (A) pure adaptation without orchestration-side maturity
tracking — loses the "can this change finish?" semantics the pipeline needs;
(B) fork wagui's state machine to add `proposed` etc. and relax the confirm
gate — dilutes G2 (spec fidelity) and diverges from upstream.

## Forward-path rules (verbatim from approved decision, m00208)

1. **SPEC_BINDING**: create specs with a wagui-legal initial status
   (`generated` or `under_review`). Sources may be empty, or cite the design
   doc where wagui allows non-code sources; do not require the confirm gate to
   pass. Output `spec_ids[]` for the plan.
2. **PLANNING**: tasks must reference these not-yet-`confirmed` spec_ids. This
   does not violate wagui because nothing claims they are confirmed. Gate
   `plan_has_spec_ids`: spec ids merely need to *exist in the store*.
3. **After IMPLEMENTING**: once code exists, backfill real code citations
   (path + line range + digest), then transition to `confirmed` through wagui's
   API (the citation-verified check now passes). Orchestration marks the spec's
   dev-view maturity as implemented/verified.
4. **VERIFYING / FINISHING**: mandatory `wg_verify_citations` + `wg_check_drift`.
   For specs this change claims implemented: if they still cannot be
   `confirmed`, or drift reports problems → block DONE. Overrides require an
   audit record (who, when, why).

## Pipeline state machine (orchestration)

States (from `docs/specs/03-CORE-WORKFLOW.md`): `IDLE → CLARIFYING → DESIGN_REVIEW → SPEC_BINDING →
PLANNING → READY_TO_IMPLEMENT → IMPLEMENTING → VERIFYING → REVIEWING →
FINISHING → DONE`, with failure fallbacks to the nearest reasonable prior state
(never skip to DONE). `DESIGN_REVIEW` rejection returns to `CLARIFYING`.

Orchestration must answer "which state am I in, and why can't I advance".

## Gates (from `docs/specs/06-AUTOMATION-AND-HOOKS.md` §6.4)

| Gate | Check | On failure |
|---|---|---|
| `has_approved_design` | approved design exists | back to CLARIFYING |
| `specs_bound` | valid `spec_ids[]` produced | stay in SPEC_BINDING |
| `plan_has_spec_ids` | every task has non-empty spec_ids (existence in store suffices) | fix plan |
| `tests_pass` | tests pass (interface first, mock ok in Phase 1) | stay in VERIFYING |
| `citations_ok` | relevant citations verify (or logged override) | stay in VERIFYING |
| `no_blocking_drift` | drift report clean (or logged override) | stay VERIFYING/FINISHING |
| `review_done` | critical review issues resolved | stay in REVIEWING |

Strict checks apply to specs *this change claims implemented*; the fast path
(docs/specs/03-CORE-WORKFLOW.md §3.3) exists for trivial changes but must log its justification and
still run final tests + any relevant drift/citation checks.

## Enforcement: dual-track (conflict 3 resolution)

pi (and most harnesses) cannot physically intercept arbitrary tool calls.
Enforcement is therefore:

- **Hard track**: orchestration / MCP-facing APIs return errors and produce no
  side effects on illegal transitions or unmet gates. "Done" claims and state
  advances must pass through APIs that refuse.
- **Soft track**: skills + SessionStart bootstrap repeatedly instruct the agent
  to call the checking tools and respect pipeline state.

Do not design as if agent code-writes could be physically blocked; block at
completion-claim and state-advance points.

## New skills (from `docs/specs/04-SKILLS-AND-TRIGGERS.md` §4.2C)

`sw-using-superwagui` (bootstrap), `sw-bind-design-to-specs`,
`sw-plan-with-specs`, `sw-verify-before-finish`, `sw-pipeline-status`,
`sw-fast-path`. Each SKILL.md documents trigger, inputs, outputs, failure
behavior, and hand-off to the next stage. The forward-path rules above are
written into `sw-bind-design-to-specs` and `sw-verify-before-finish` contracts
(and into an implementation note in `docs/specs/05-SPEC-STORE-INTEGRATION.md`).

## Architecture / structure

TypeScript, pnpm workspace (wagui style). Layout per `docs/specs/07-DIRECTORY-STRUCTURE.md`:
`packages/orchestration` (state-machine.ts, gates.ts, pipeline.ts),
`packages/core` (shared types/config), `packages/skills/sw-*/SKILL.md`,
`extensions/pi/`, `hooks/`, `tests/`, `examples/`, `docs/`.

Integration strategy: **option A (dependency/submodule) first** — superpowers
skills referenced as dependency/vendor copy; wagui consumed via its packages
(store core + MCP server) and `wg_*` skills; superwagui only implements
orchestration + wrappers. Record the choice in Phase 0.

Config (`superwagui.config.json`): `specStoreRoot`, `strictMode`,
`allowFastPath`, `requireSpecIdsOnTasks`, `blockOnDrift`, `harness`.

## Audit trail (from `docs/specs/05-SPEC-STORE-INTEGRATION.md` §5.7)

Must record: spec create/update/transition, review decisions, drift detected /
fixed / overridden, task↔spec_ids bindings, final VERIFYING/FINISHING results.

## Phasing

Per docs/specs/08-IMPLEMENTATION-PHASES.md: Phase 0 skeleton → Phase 1 state machine + gates → Phase 2 spec
binding + plan enforcement → Phase 3 verification gates → Phase 4 bootstrap +
automation → Phase 5 end-to-end example → Phase 6 reverse path → Phase 7
multi-harness polish. One phase at a time; acceptance per docs/specs/09-ACCEPTANCE-CRITERIA.md; upstream
API/doc mismatches resolve in favor of source code, with the delta noted.

## Constraints

- MIT license throughout; no GPL-incompatible deps.
- Never edit `specs/` outside the wagui store API (wagui iron rule).
- Never modify wagui core state machine or confirmed gate.
- `repo/` reference trees stay out of git.
- Generated run artifacts live under the working cwd, never inside upstream
  packages.

## Left to the builder

Exact TS interfaces for pipeline state persistence (file vs SQLite), gate
evaluation ordering internals, skill wording, test harness choice beyond
"must be runnable", and CLI ergonomics.