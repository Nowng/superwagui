---
name: spwg-using-superwagui
description: Use when starting any conversation, when a new development request arrives, or whenever you are unsure which superwagui stage/skill applies — establishes the mandatory pipeline (CLARIFYING first, spec binding, TDD, verification, gated DONE) and routes to the correct skill.
---

# Using Superwagui (Bootstrap)

<SUBAGENT-STOP>
If you were dispatched as a subagent to execute a specific task, ignore this skill.
</SUBAGENT-STOP>

<EXTREMELY_IMPORTANT>
superwagui runs every non-trivial development request through a fixed pipeline.
A NEW DEVELOPMENT REQUEST MUST ENTER CLARIFYING (brainstorming) FIRST —
you may NOT start writing code, planning, or "quick fixing" in response to a
new feature/behavior request without going through the pipeline.

IF A GATE BLOCKS A TRANSITION, YOU DO NOT HAVE A CHOICE. THE STATE STAYS.
You cannot rationalize your way past a gate. Only the evidence gates
(citations_ok, no_blocking_drift) accept a recorded human override
(`spwg override <gate> --by <who> --reason <text>`); every other blocked gate
must be fixed.

This is not negotiable.
</EXTREMELY_IMPORTANT>

## The Rule

**Before any response or action to a development request**, determine the
current pipeline state and route to the skill for that stage. When in doubt,
run `spwg status` — it reports the state, the legal next states, and why
transitions are blocked.

Then announce "Using [skill] to [purpose]" and follow the skill exactly.

## Pipeline: states, gates, and routing

| State | What happens here | Skill / action | Gate to leave |
|---|---|---|---|
| IDLE | fresh project | new request → CLARIFYING | — |
| CLARIFYING | understand intent, explore options | `brainstorming` | — |
| DESIGN_REVIEW | human approves the design | present design, get explicit approval | `has_approved_design` |
| SPEC_BINDING | design → EARS spec candidates in the store | `spwg-bind-design-to-specs` | `specs_bound` |
| PLANNING | write tasks, each with `spec_ids` | `spwg-plan-with-specs` | `plan_has_spec_ids` |
| READY_TO_IMPLEMENT | isolate workspace | `using-git-worktrees` | — |
| IMPLEMENTING | TDD, one task at a time | `test-driven-development` (+ harness delegation for parallel tasks) | — |
| VERIFYING | run the real verification | `spwg-verify-before-finish` | `tests_pass` |
| REVIEWING | code review | `requesting-code-review`, `receiving-code-review` | `review_done` |
| FINISHING | integrate the branch | `finishing-a-development-branch` | — |
| DONE | terminal | — | `citations_ok` + `no_blocking_drift` |

The full gate table (7 gates) lives in `packages/orchestration/src/gates.ts`
and `docs/specs/06-AUTOMATION-AND-HOOKS.md`. Entering a gated state requires
the listed gates to pass; illegal transitions are refused by the pipeline API.

## Enforcement: dual-track

- **Hard track**: the orchestration API and CLI refuse illegal transitions and
  unmet gates — no side effects on refusal. "Done" claims must pass through
  `spwg verify` (tests + citations + drift) and the DONE gate.
- **Soft track**: this bootstrap and the stage skills repeatedly instruct you
  to check state (`spwg status`), respect gates, and never claim success without
  a passing report.

You cannot physically be stopped from writing code, but you cannot *finish*
either: completion is gated. Do not treat "the editor let me" as permission
to skip a stage.

## Commands

```bash
# state, legal next states, blocked reasons
pi spwg status

# advance the pipeline (refuses illegal transitions / unmet gates)
pi spwg advance <STATE>

# validation helpers
pi spwg validate-specs <drafts.json>
pi spwg validate-plan <plan.json>

# real verification (tests + citations + drift); exit 1 when not ok
pi spwg verify [--store <root>] [--test-cmd <cmd>]

# human escape hatch — records an auditable override (by/reason required)
pi spwg override <gate> --by <who> --reason <text>
```

## Finding specs: query vs search

- `swg_spec_query` — structured filter: narrow nodes by status / type / nature /
  missing evidence ("all under_review requirements").
- `swg_spec_search` — full-text (or substring) search over node content
  ("specs that mention rate limiting").

Rule of thumb: know the attribute value → query; know the words → search.

## Red Flags

These thoughts mean STOP — you're rationalizing:

| Thought | Reality |
|---------|---------|
| "This is a trivial change, I'll just code it" | Trivial changes still go through the pipeline; the fast path (if any) must be logged, not improvised. |
| "The user said 'just do it'" | User instructions take precedence — but say so explicitly and record it; defaults are gates. |
| "Tests probably pass" | Run `spwg verify`. Evidence before assertions. |
| "I already know this skill" | Skills evolve. Read the current version. |
| "The gate is wrong" | File the complaint; evidence gates (citations_ok, no_blocking_drift) accept a recorded override with a reason — don't bypass. |
| "I'll check state later" | `spwg status` is cheap; check BEFORE acting. |
| "Code written = done" | DONE is gated by citations + drift. Code without specs is drift waiting to happen. |

## User Instructions

User instructions (AGENTS.md, CLAUDE.md, direct requests) take precedence over
skills, which in turn override default behavior. Only skip pipeline stages
when your human partner has explicitly told you to — and record it.

## Hand-off

- Stage semantics: `docs/specs/03-CORE-WORKFLOW.md`
- Gates: `docs/specs/06-AUTOMATION-AND-HOOKS.md`
- Skills catalog: `packages/skills/README.md`
- Pipeline state observation: `spwg-pipeline-status` skill