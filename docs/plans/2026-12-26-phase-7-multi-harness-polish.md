# Phase 7 Plan: Multi-Harness and Polish

- **Branch**: `phase-7-polish`
- **Date**: 2026-12-26
- **Source of truth**: `docs/specs/08-IMPLEMENTATION-PHASES.md` §Phase 7, `03-CORE-WORKFLOW.md` §3.3 (Fast Path), `04-SKILLS-AND-TRIGGERS.md` §C (sw-fast-path), `06-AUTOMATION-AND-HOOKS.md` §6.5 (harness correspondence), `07-DIRECTORY-STRUCTURE.md` (extensions/ per harness), `02-ARCHITECTURE.md` §2.6 (harness priority pi → Claude Code)

## Spec Gap Record (Execution Rule 4)

Phase 7 exists in the specs only as a bullet list (08 §Phase 7); **there is no dedicated spec document, and 09-ACCEPTANCE-CRITERIA.md has no Phase 7 acceptance section either**. Two other spec requirements are not yet implemented:

1. `04-SKILLS-AND-TRIGGERS.md` §C and `07-DIRECTORY-STRUCTURE.md` §7.1 both require the `sw-fast-path` skill — currently missing from `packages/skills/`.
2. `03-CORE-WORKFLOW.md` §3.3 requires "Orchestration should record the reason a fast path was used" — currently orchestration has no fast path recording mechanism.

**Modification proposal**: this plan proposes the Phase 7 acceptance criteria (below), writes them into 09 with T1 marked "(Phase 7 plan proposal, 2026-12-26)", then checks them off one by one with evidence. Do not silently deviate from the specs.

## Goal

Turn the five Phase 7 items into concrete, testable deliverables; things that cannot be verified in this environment (actual Claude Code / Cursor behavior) are delivered as templates + docs with the limitations stated explicitly (06 §6.5).

## Proposed Phase 7 Acceptance Criteria (to write into 09)

- [ ] `sw help` lists all subcommands; unknown subcommands get approximate suggestions; corrupt session files get actionable error messages
- [ ] `sw doctor` can diagnose common problems (missing/corrupt session, store cannot open, facts missing or stale, gate block reasons, unknown pool) and output actionable hints
- [ ] Fast path has strict criteria and a recording mechanism (`sw fastpath`); the `sw-fast-path` skill exists with trigger conditions/inputs/outputs/failure behavior clearly written
- [ ] Claude Code and Cursor integration templates exist, JSON configs are valid, limitations are marked (06 §6.5)
- [ ] A large-repo performance test script exists and results are recorded (not a mandatory gate)
- [ ] CONTRIBUTING.md exists; root README "current progress" updated; 00 index updated

## Tasks

| # | Task | Commit |
|---|------|--------|
| T1 | Plan doc + spec gap record + proposed acceptance section in 09 | `docs: phase 7 plan` |
| T2 | CLI polish: `sw help`, `sw doctor`, unknown subcommand suggestions, improved corrupt session / invalid JSON error messages + tests | `feat(cli): help, doctor, actionable error messages` |
| T3 | Fast path: `pipeline.recordFastpath` + `sw fastpath` (strict criteria: reason required and ≥10 characters; with --store, --scope required and must not intersect citation paths) + `sw-fast-path` skill + tests | `feat(orchestration): logged fast path + sw-fast-path skill` |
| T4 | Multi-harness: `docs/specs/12-MULTI-HARNESS.md` (support matrix + limitations) + `extensions/claude-code/` (SessionStart hook template + settings template + session-start.mjs) + `extensions/cursor/` (rules template + mcp template) + template validity tests | `feat(integrations): claude code + cursor templates` |
| T5 | Performance: `scripts/perf-large-repo.mjs` (generate a synthetic large repo, measure scan/seed/verify/coverage/drift) + record the baseline into `docs/perf/` | `test(perf): large repo benchmark + baseline` |
| T6 | Community docs: CONTRIBUTING.md + root README Phase 7 section + 00 index + 09 acceptance checkboxes with evidence | `docs: phase 7 acceptance` |

## Risks

- Claude Code / Cursor templates cannot be verified e2e in this environment → only test "JSON valid, hook script output legal, files exist"; docs state explicitly "templates, not tested in this environment".
- Performance numbers are machine-dependent → record them as baseline (with environment notes), not as a mandatory gate.
- `sw doctor`'s citation spot-check needs `--repo`; skip with a hint when absent.