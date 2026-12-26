# Phase 3 Plan — Verification Gates, sw-verify-before-finish, Overrides

Branch: `phase-3-verifying` (from main @ ebac7df, Phase 1+2+2.5 merged)
Date: 2026-12-26
Source of truth: `docs/specs/08-IMPLEMENTATION-PHASES.md` Phase 3 + `docs/specs/09-ACCEPTANCE-CRITERIA.md` Phase 3 section.

## Goal

Turn the Phase 1 placeholder flags (`testsPassed`, `citationsPassed`, `driftPassed`) into a real,
hard-enforced verification layer:

1. **Verification backend** — `packages/orchestration/src/verification.ts`:
   - `runVerification(deps)` pure aggregation: three checks (tests, citations, drift) →
     `VerificationReport { ok, checks: [{id, passed, detail?, suggestions: string[]}] }`.
   - Suggestions must be **actionable** (what to fix, which tool/subcommand, which spec ids).
   - Real backends wired in CLI: tests = child_process command (default `pnpm test`);
     citations = spec-core `verifyStoreSpecs` over the store; drift = spec-core
     `scanRepo`/`loadFacts` + `checkDrift`.
2. **CLI `verify` subcommand** — loads `.superwagui/session.json`, runs the three checks
   (`--store <root>` for citations/drift, `--test-cmd` for tests), writes results into the
   session context flags, saves, prints the report, exit 1 when not ok.
3. **CLI `override` subcommand** — `override <gate> --by <who> --reason <text>`:
   validates gate id + non-empty by/reason/at (auto), records via `Pipeline.addOverride`
   (audit event), saves session. This is the human escape hatch with a mandatory paper trail.
4. **Gate hardening** — replace the `reason.includes('override')` hack in `gates.ts` with a
   proper override check (gate match + non-empty by/reason/at). GATE_BY_TARGET unchanged:
   DONE still gated by `citations_ok` + `no_blocking_drift`; REVIEWING by `tests_pass`.
   The `verify` CLI is what legitimately sets those flags from real backends.
5. **Skill** — `packages/skills/sw-verify-before-finish/SKILL.md`: contract for the agent —
   run `sw verify` (or the three MCP/CLI checks) before claiming done; never declare success
   without a passing report; on failure follow suggestions; override requires explicit human
   decision recorded via `sw override`.
6. **Tests** — `tests/orchestration/verification.test.ts` (+ gate/CLI test updates):
   - drift/citation failure blocks DONE (hard rail) with actionable suggestions;
   - success path advances through VERIFYING→…→DONE;
   - override without valid reason rejected; valid override passes gate + audit record;
   - one integration-ish test with a real temp store producing genuine drift.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Plan document (this file) | `docs: phase 3 plan` |
| 2 | verification.ts + unit tests (fake deps) | `feat(orchestration): verification backend` |
| 3 | Override hardening in gates.ts + test updates | `feat(orchestration): strict override records` |
| 4 | CLI `verify` + `override` subcommands + tests | `feat(cli): verify and override` |
| 5 | sw-verify-before-finish skill | `feat(skills): sw-verify-before-finish` |
| 6 | Acceptance doc + README update, full test/typecheck run | `docs: phase 3 acceptance` |

## Risks

- Running real `pnpm test` inside tests is slow/flaky → unit tests use injected fakes; the real
  test-command path is only exercised via CLI (documented, not asserted in vitest).
- spec-core `scanRepo` needs tree-sitter native modules — already proven working in Phase 2.5
  demo; drift integration test reuses the same temp-repo pattern.