# 09. Acceptance Criteria

This document defines the pass criteria for each Phase.  
Before declaring "Phase X complete," the coding agent must check and satisfy each item one by one.

> **Status (post-v1.2):** This is the original phase-gate acceptance record. All phases
> through v1.2 have shipped and the criteria below are met in the shipped state (see
> `CHANGELOG.md`); the checkboxes are retained here as the historical checklist.

## Phase 0 Acceptance

- [ ] The repo can successfully `pnpm install`
- [ ] `packages/orchestration`, `packages/skills`, and `packages/core` exist (they may be empty shells)
- [ ] An MIT LICENSE exists
- [ ] The root README explains the project goals, the relationship with superpowers/wagui, and the current stage
- [ ] This spec document set is included in the project (e.g., `docs/specs/`)
- [ ] The adopted integration strategy (dependency or vendor) is documented in writing

## Phase 1 Acceptance

- [ ] The state machine implements the main states defined in `03-CORE-WORKFLOW.md`
- [ ] Illegal state transitions are rejected and return a clear error
- [ ] At least the following gates have their logical interface and basic behavior implemented:
  - `has_approved_design`
  - `specs_bound`
  - `plan_has_spec_ids`
  - `tests_pass` (may be mocked for now)
  - `no_blocking_drift` (may be mocked for now)
- [ ] `spwg-pipeline-status` can report the current state and the failing gates
- [ ] There are unit tests covering state transitions and gates
- [ ] All tests pass

## Phase 2 Acceptance

- [x] The Spec Store can be opened / used (integrating wagui capabilities)
- [x] `spwg-bind-design-to-specs`:
  - After inputting a simple Design, it produces a non-empty `spec_ids[]`
  - On failure there is a clear error message
- [x] `spwg-plan-with-specs`:
  - Every produced task contains `spec_ids`
  - If a task is missing `spec_ids`, validation fails
- [x] The state machine uses the above capabilities during the SPEC_BINDING / PLANNING stages
- [x] There is at least one automated test or reproducible script demonstrating "design → specs → plan"
- [x] Tests pass

## Phase 2.5 Acceptance (direction correction: vendor + built-in swg_* MCP server + skills incorporation)

- [x] wagui core vendored as `packages/spec-core` (@superwagui/spec-core); all vendored tests pass; zero modifications to the core state machine and the confirmed gate
- [x] wagui mcp vendored as `packages/spec-mcp` (@superwagui/spec-mcp); all 16 tools `wg_*` → `swg_*`; handler logic unchanged
- [x] `node packages/spec-mcp/dist/index.js` can start the stdio server ("[superwagui-mcp] listening on stdio")
- [x] The demo script (`scripts/phase2-demo.mjs`) switched to the built-in server; the whole flow does not depend on `repo/wagui` or external installation; PHASE2 DEMO PASS (including the hard-track negative case)
- [x] The skill contracts (spwg-bind-design-to-specs / spwg-plan-with-specs) switched to `swg_*`
- [x] The superpowers skills were incorporated into `packages/skills/` (9 superpowers-derived skills remain after v1.1 pruning, plus 6 `spwg-*` pipeline skills added by superwagui); residual `superpowers:` references have been cleared (grep returns zero)
- [x] `NOTICE.md` has complete MIT notices for both upstreams (wagui © 2026 Nowng, superpowers © 2025 Jesse Vincent)
- [x] `pnpm test` (35 files / 237 tests) / `pnpm typecheck` / demo all pass

Known limitation: the superpowers SessionStart bootstrap (`.pi/extensions/superpowers.ts`) has not been incorporated; it belongs to Phase 4 scope.

## Phase 3 Acceptance

- [x] `spwg-verify-before-finish` runs (or calls):
  - [x] Tests (`spwg verify --test-cmd <cmd>`, default `pnpm test`)
  - [x] citation verification (`verifyStoreSpecs`: existence + line-range + digest)
  - [x] drift check (`scanRepo` + `checkDrift`: changed/moved/missing)
- [x] When drift or citation fails, the pipeline **must not** enter DONE
  - The `citations_ok` / `no_blocking_drift` gates in `gates.ts` guard FINISHING→DONE; `spwg status` verified blocked in practice (covered by override tests)
- [x] Human override is supported, and every override must be written to an inspectable record (reason, time, operator)
  - `spwg override <gate> --by <who> --reason <why>`; `OverrideRecord{gate,by,reason,at}` persisted in the session `ctx.overrides`; records with blank by/reason are invalid (the gate remains blocked)
- [x] Returns actionable fix suggestions on failure
  - Each failed check comes with `detail` + `suggestions` (citations list the failing spec ids and the `swg_spec_upsert` fix path; drift lists the finding types; tests provides the `spwg override tests_pass` hint)
- [x] There are tests covering both the "blocked on failure" and "released on success" paths
  - Blocking: no store root, failing test command, real drift (code changed after mining); released: green store passes all three checks, valid override unblocks
- [x] Tests pass (37 files / 287 tests, `pnpm test`; `pnpm typecheck` all green)

Phase 3 deliverables (paths as of Phase 3; `verification.ts`, `pipeline.ts`, and `gates.ts` moved to `packages/app-service/src/` in v1.1):
- `packages/orchestration/src/verification.ts` — `runVerification` (tests/citations/drift three checks + suggestions)
- `packages/orchestration/src/pipeline.ts` — `recordVerification` maps check results to gate ctx flags + audit event
- `packages/orchestration/src/cli.ts` — `verify` / `override` subcommands
- `packages/orchestration/src/gates.ts` — the `citations_ok` / `no_blocking_drift` gates and `hasValidOverride`
- `packages/skills/spwg-verify-before-finish/` — skill contract (including that override is a human decision; the agent cannot self-serve)

Known limitation: the drift check requires the store source root to look like a code repo (`looksLikeCodeRoot`); otherwise it reports unverifiable rather than a hard failure; override records are stored in the session ctx (`session.json`) — inspectable but not a standalone ledger file.

## Phase 4 Acceptance

- [x] The `spwg-using-superwagui` bootstrap exists, and its content includes the mandatory workflow declaration
  - `packages/skills/spwg-using-superwagui/SKILL.md`: mandatory workflow declaration wrapped in `<EXTREMELY_IMPORTANT>` (for a new development request, the first step is to check status; when IDLE, run `spwg advance CLARIFYING` instead of writing code directly) + state machine summary + gate/override rules + state→skill routing table + red flags
- [x] It can be installed on at least one target harness (pi) and take effect in a new session
  - Verified in practice: `HOME=$(mktemp -d) pi install <repo>` exit 0; `pi list` lists the package; `pi extensions list` shows `extensions/pi/index.ts` enabled ([x]); the injection logic is covered by `tests/extensions/pi-extension.test.ts` (fake pi harness): marker injected after session_start/compact, no duplicate injection
- [x] New development requests are guided into CLARIFYING (instead of writing code directly) — at least reproducible in the docs and demos
  - `node scripts/phase4-demo.mjs` all green (PHASE4 DEMO PASS): IDLE → `spwg advance CLARIFYING` → state becomes CLARIFYING; illegal jump CLARIFYING→REVIEWING exit 1 + legalNext; and it prints a snippet of the bootstrap mandatory workflow declaration
  - The `spwg advance` subcommand (`packages/orchestration/src/cli.ts`): ILLEGAL_TRANSITION exit 1, GATE_BLOCKED exit 1 + lists blocking gates, unknown state exit 2
- [x] The installation steps are documented
  - `README.md` Phase 4 section: the two methods `pi install <repo>` and repo-local + verification steps; `packages/skills/README.md` completed with all spwg-* skills
- [x] The state can be observed with `spwg-pipeline-status`
  - The `spwg-pipeline-status` skill (Phase 1) + the `spwg status` CLI: prints state/legalNext/blocked; demo step 1/3 verified in practice that the IDLE→CLARIFYING state is observable

Known limitation: actual injection verification at the pi session level requires a real provider session (the fake-pi test pins the minimal surface it depends on: `on` registration, handler returning `{messages}`); `pi.skills` glob expansion uses `pi extensions list` + package registration as indirect evidence.

## Phase 5 Acceptance

- [x] There is a complete, reproducible small-project demo in `examples/`
  - `examples/counter-service/`: requirements.md (4 EARS types), design.md, specs-drafts.json (4 entries), plan.json (spec_ids), src/counter.js, test/counter.test.js (node:test 4 cases), build-store.ts, README.md (manual walkthrough), RUNLOG.md (run log)
- [x] The demo covers: requirements → design → bind specs → plan (with spec_ids) → implementation → verify → finish
  - `scripts/phase5-demo.mjs` steps 1–8 full chain: gate breakpoint rejects unrecorded advance, TDD red/green, store build (4 specs citing src/counter.js:4-29), verify all three checks pass, final DONE (recorded in RUNLOG.md)
- [x] Following the docs, the happy path can be walked end to end
  - 2026-12-26, ran through item by item following the `examples/counter-service/README.md` Manual walkthrough: red → record design/specs/plan → green 4/4 → build-store → verify → VERIFYING → REVIEWING → FINISHING → DONE, `spwg status` prints DONE
- [x] The root README was updated with usage and current progress
  - README.md Phase 5 section: example contents, `spwg record` semantics, demo commands, known limitations (MCP and CLI tracks run in parallel; reverse belongs to Phase 6)
- [x] The known limitations are clearly written
  - README Phase 5 known limitations + RUNLOG environment notes; the Phase 6 reverse path is explicitly stated as not started

## Phase 6 Acceptance (executed)

- [x] The reverse path has documentation and at least one demo
  - `docs/specs/11-REVERSE-PATH.md` (overview diagram, per-step semantics, unknown discipline, known limitations) + `packages/skills/spwg-reverse/SKILL.md` (trigger/input/output/failure behavior)
  - `examples/reverse-demo/` (target 4 functions, candidates 3 verified + 1 broken digest, rework payload, plan.json, README walkthrough) + `scripts/phase6-demo.mjs` (outputs `PHASE6 DEMO PASS`; ran green on 2026-12-26)
- [x] Specs extracted from code can enter review, and once confirmed are used by subsequent plan/tasks
  - After seeding, the verified ones land in `under_review` and enter the review queue; the broken digest lands in `unknown`; `confirm` on unknown is rejected by the gate (exit 1); the rework seed goes `unknown → under_review` and then confirm succeeds; `record specs --ids` (4 entries) → `record plan` (3 tasks) → `validate-plan` passed → verify citations 4/4, drift clean, coverage 4/4
- [x] The junction points with the forward flow are explained
  - `11-REVERSE-PATH.md` §11.5 (the three steps record specs / record plan / validate-plan) + the "The junction point" section in `examples/reverse-demo/README.md` + the root README Phase 6 section

## Phase 7 Acceptance (Phase 7 plan proposal, 2026-12-26)

> Spec gap record: Phase 7 has only a bulleted list in 08 and no dedicated spec document; the criteria below are
> proposed by `docs/superwagui/plans/2026-12-26-phase-7-multi-harness-polish.md`, recorded per execution rule 4.

- [x] `spwg help` lists all subcommands; unknown subcommands get approximate suggestions; a corrupted session file gives an actionable error message
  - `spwg help` lists 17 subcommands (cli.ts SUBCOMMANDS: status, validate-specs, validate-plan, verify, override, advance, record, plan, scan, seed, review, coverage, dossier, doctor, repair, version, help); unknown → editDistance approximate suggestion (cli.ts suggestSubcommand); corrupt session → `session file corrupt` actionable error + tests cli.test.ts (commit 59341ac; `repair`/`version` added in v1.6/v1.8)
- [x] `spwg doctor` can diagnose common problems (session missing/corrupt, store cannot be opened, facts missing or stale, gate blocking reasons, unknown pool) and output actionable hints
  - `spwg doctor` (cli.ts runDoctor, commit 59341ac) checks session/store/facts/gates/unknown pool item by item and prints hints
- [x] ~~The fast path has strict criteria and a recording mechanism (`sw fastpath`); the `sw-fast-path` skill exists with trigger conditions/input/output/failure behavior clearly written~~ **REMOVED in v1.1 (WS0)** — command, skill, and API removed; every change goes through the full pipeline
  - Historical evidence (Phase 7, commit 43b4502): `sw fastpath --by --reason [--store --scope]` (cli.ts runFastpath: FASTPATH_MIN_REASON=10, scope intersected with cited sources → exit 1); `packages/skills/sw-fast-path/SKILL.md`; `pipeline.recordFastpath`
- [x] Claude Code and Cursor integration templates exist; the JSON configs are valid; the limitations are marked (06 §6.5)
  - `extensions/claude-code/{settings.template.json,session-start.mjs}`, `extensions/cursor/{superwagui-rules.mdc,mcp.template.json}`, `docs/specs/12-MULTI-HARNESS.md` (§ limitations, 4 items); tests/extensions/templates.test.ts 6 tests (commit 4ffda82)
- [x] A large-repo performance test script exists and the results are recorded (not a mandatory gate)
  - `scripts/perf-large-repo.mjs` + `docs/perf/baseline.json` (200 files / 2000 functions: scan 72ms, seed 15ms, verify 12ms, coverage 2ms, drift 3ms; includes environment notes) (commit fcd32bc)
- [x] CONTRIBUTING.md exists; the root README "Current progress" is updated; the 00 index is updated
  - `CONTRIBUTING.md` (iron rules/commands/workflow/testing conventions); the root README "Phase 7 — multi-harness & polish ✅" section; the `docs/specs/00-README.md` navigation table adds a 12-MULTI-HARNESS.md row

## General Acceptance Rules (All Phases)

1. The mandatory gates defined in this spec must not be removed or bypassed (unless the spec itself is updated).
2. Every public skill's SKILL.md must clearly state its trigger conditions, input, output, and failure behavior.
3. When declaring a Phase complete, the corresponding acceptance checkbox results must be listed in the PR / commit message or progress document.
4. If an item cannot be completed for now, it must be marked as a known limitation rather than silently omitted.