# superwagui
![image caption](image/icon.png)
superwagui integrates two MIT-licensed tools into one enforced development pipeline:

- **[superpowers](https://github.com/obra/superpowers)** — process discipline for coding agents (brainstorming → design → plan → TDD implement → review → verify → finish).
- **[wagui](https://github.com/Nowng/wagui)** — spec-store truthfulness: EARS-style spec nodes mined from or written for code, with citation verification, lifecycle gating, and drift reports.

The idea: superpowers' process gates and wagui's spec store under a single
orchestration pipeline that **refuses to advance** (or to claim "done") when a
gate fails — e.g. tasks without `spec_ids`, broken citations, or blocking drift.

## Relationship to the upstream tools

- **Vendor strategy (Phase 2.5 revision)**: users install superwagui only —
  they never install superpowers or wagui separately. wagui's spec-store
  engine is vendored into `packages/spec-core/` and its MCP server into
  `packages/spec-mcp/`, where all 16 tools are renamed **`wg_*` → `swg_*`**
  (e.g. `swg_store_open`, `swg_spec_upsert`, `swg_verify_citations`) to avoid
  namespace collisions. superpowers' 15 process skills are vendored into
  `packages/skills/` under their original names. See `NOTICE.md` for
  attributions and `docs/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`.
- The vendored wagui core's state machine and `confirmed` citation-verified
  gate are **never modified** (the iron rule from the original Approach C
  decision is preserved); superwagui keeps its own orchestration-level
  pipeline state and spec maturity view.
  See `docs/superpowers/specs/2026-12-26-superwagui-design.md`.
- Upstream reference trees (superpowers, wagui) are **not** committed; if you
  need to cross-reference the originals during development, clone them under
  `repo/` (e.g. `git clone git@github.com:Nowng/wagui.git repo/wagui`).

## Spec documents

- Idea specs: `docs/specs/00-README.md` … `docs/specs/10-CODING-AGENT-INSTRUCTIONS.md`
- Approved design: `docs/superpowers/specs/2026-12-26-superwagui-design.md`
- Implementation plans: `docs/superpowers/plans/`, `docs/plans/`

## Progress

Checkboxes mirror `docs/specs/09-ACCEPTANCE-CRITERIA.md`.

### Phase 0 — skeleton
- [x] Repo can successfully `pnpm install`
- [x] `packages/orchestration`, `packages/skills`, and `packages/core` exist (may be empty shells)
- [x] MIT LICENSE exists
- [x] Root README explains the project goals, the relationship to superpowers/wagui, and the current phase
- [x] This spec document set is included in the project (`docs/specs/`)
- [x] The chosen integration strategy (dependency or vendor) is documented in writing

### Phase 1 — state machine + gates
- [x] The state machine implements the main states defined in `03-CORE-WORKFLOW.md`
- [x] Illegal state transitions are rejected with a clear error
- [x] Gate logic interface and basic behavior (has_approved_design / specs_bound / plan_has_spec_ids / tests_pass / no_blocking_drift)
- [x] `sw-pipeline-status` can report the current state and failing gates
- [x] Unit tests cover state transitions and gates
- [x] All tests pass

### Phase 2 — spec store integration (wagui)
- [x] Can open / use the Spec Store (integrated wagui capabilities)
- [x] `sw-bind-design-to-specs`: produces non-empty `spec_ids[]`; failures give clear error messages
- [x] `sw-plan-with-specs`: every task includes `spec_ids`; validation fails when missing
- [x] The state machine uses the above capabilities during the SPEC_BINDING / PLANNING phases (`plan_has_spec_ids` gate now goes through `validatePlanBinding`)
- [x] Automated tests + a repeatable script demoing "design → specs → plan" (vitest + `scripts/phase2-demo.mjs` real MCP round-trip)
- [x] All tests pass

Phase 2 deliverables:
- `packages/orchestration/src/spec-binding.ts` — design→spec draft validation layer (id/enum/confidence checks, `validatePlanBinding`)
- `packages/orchestration/src/cli.ts` — `validate-specs` / `validate-plan` subcommands (hard-track validation entry)
- `packages/skills/sw-bind-design-to-specs/`, `packages/skills/sw-plan-with-specs/` — two skill contracts
- `scripts/phase2-demo.mjs` — repeatable demo against the built-in spec-mcp server (open store → upsert → query → negative-case rejection)
- Strategy note: the wagui core state machine and the `confirmed` citation-verified gate are unmodified (Approach C); demo negative cases confirm the store rejects illegal ids and `confirmed` without citations (hard track).

### Phase 2.5 — vendor + built-in swg_* MCP server ✅
- [x] wagui core vendored as `packages/spec-core` (@superwagui/spec-core); all vendored tests pass
- [x] MCP server vendored as `packages/spec-mcp`, 16 tools `wg_*` → `swg_*`, handler logic unchanged
- [x] `node packages/spec-mcp/dist/index.js` can start the stdio server
- [x] demo script switched to the built-in server; the full flow does not depend on `repo/wagui` or external installs
- [x] superpowers' 15 skills brought into `packages/skills/`, with no leftover `superpowers:` references
- [x] `NOTICE.md` has complete dual-upstream MIT attributions
- [x] `pnpm test` / `pnpm typecheck` / demo all pass

### Phase 3 — verification gates ✅
- [x] `sw-verify-before-finish` runs tests + citation verification + drift check
- [x] When drift/citation checks fail, the pipeline cannot enter DONE (`citations_ok`/`no_blocking_drift` gate)
- [x] Human overrides are written to auditable records (`sw override <gate> --by --reason`; gate/by/reason/at persisted, blank records invalid)
- [x] Failures return actionable fix suggestions (each check includes detail + suggestions)
- [x] Tests cover both the "failure blocks" and "success passes" paths
- [x] Tests pass (37 files / 287 tests; typecheck all green)

Phase 3 deliverables:
- `packages/orchestration/src/verification.ts` — three-check backend (tests/citations/drift) + actionable suggestions
- `packages/orchestration/src/cli.ts` — `sw verify` / `sw override` subcommands
- `packages/orchestration/src/gates.ts` — DONE gate (citations_ok / no_blocking_drift) and valid-override determination
- `packages/skills/sw-verify-before-finish/` — "no completion claim without a passing report" skill contract

### Phase 4 — bootstrap & automated triggers ✅
- [x] The `sw-using-superwagui` bootstrap skill exists, containing the mandatory process declaration (EXTREMELY_IMPORTANT style)
- [x] At least one target harness (pi) can be installed and takes effect in a new session (repo-local extension + `pi install` steps below)
- [x] New development requests are guided into CLARIFYING (reproducible with `node scripts/phase4-demo.mjs`)
- [x] Installation steps are documented (this section + `packages/skills/README.md`)
- [x] State can be observed with `sw-pipeline-status` / `sw status`

Phase 4 deliverables:
- `packages/skills/sw-using-superwagui/SKILL.md` — bootstrap skill: the first step for any new development request is to check state; when IDLE, run `sw advance CLARIFYING` first instead of writing code directly; includes state machine summary, gate/override rules, state→skill routing table, red flags
- `extensions/pi/index.ts` — pi extension: after session_start/session_compact, injects the bootstrap into the context of every provider request (does not write back to history, does not inject repeatedly)
- `packages/orchestration/src/cli.ts` — `sw advance <STATE>` subcommand: mechanical entry for IDLE→CLARIFYING; illegal jumps exit 1 + legalNext; when a gate is blocked, lists blocking gates
- `scripts/phase4-demo.mjs` — reproducible demo: IDLE → advance CLARIFYING → illegal jump rejected → prints the mandatory process declaration

#### Installation (pi)

```sh
# Option 1: install from GitHub (the supported way — clones the repo and registers
# the pi-package manifest: extension + sw-* skills + the `pi sw` CLI entry +
# the swg_* MCP server)
pi install git:github.com/Nowng/superwagui

# Option 2: install from a local checkout (same manifest, referenced in place)
pi install /path/to/superwagui

# Option 3: repo-local (run pi directly inside the superwagui repo; the extension is auto-discovered via pi.extensions)
cd /path/to/superwagui && pi
```

##### Removing the upstream packages (recommended)

superwagui supersedes both upstream tools — it ships the merged workflow
(superpowers' skills discipline + wagui's spec pipeline) as a single package,
and users install **only** superwagui. If you previously installed `superpowers`
or `wagui` into pi, remove them so exactly one workflow package remains:

```sh
pi list                            # see which packages are registered
pi uninstall <superpowers-source>  # the source string as originally installed,
pi uninstall <wagui-source>        # e.g. git:github.com/obra/superpowers
```

`pi uninstall` is an alias for `pi remove`; alternatively delete the entries
from `packages[]` in `~/.pi/agent/settings.json` by hand.

Keeping the upstream packages installed alongside superwagui causes real
conflicts, not just clutter:

- **Competing skills** — upstream `superpowers` skills (`brainstorming`,
  `writing-plans`, `executing-plans`, …) overlap the `sw-*` pipeline skills;
  the model may pick an upstream variant and skip the spec gates.
- **Two pipeline state machines** — superwagui drives one `.wagui/` state per
  repository; a leftover wagui installation can read or write competing state.
- **LLM confusion** — overlapping instructions and tool surfaces make the model
  mix workflows from different packages mid-task.

After removal, start a fresh pi session and confirm only `superwagui` remains
in `pi list` (and the `superwagui:using-superwagui bootstrap` marker is
injected at session start).

The CLI shipped with the package is the committed bundle `bin/sw.mjs` (zero npm
dependencies; rebuild with `pnpm build:bundle` — see `CONTRIBUTING.md`). Native
extras (tree-sitter grammars for `sw scan`, better-sqlite3 for the index) are
optional: without them the affected subcommands fail with a descriptive hint
instead of crashing.

`sw scan` is the one subcommand that needs those natives: after installing,
run `pnpm install` once in the installed package directory
(`~/.pi/agent/git/github.com/Nowng/superwagui/`) to enable fact extraction.
The CLI prints this hint itself when the grammars are missing.

The MCP server is the committed bundle `bin/spec-mcp.mjs` (zero npm
dependencies, same `pnpm build:bundle` build). The root `mcp.json` is declared
through the package manifest (`pi.mcp`), so **pi-mcp-adapter** starts it
automatically in every session that has this package installed; its 16 tools
appear as `mcp__superwagui__spec__swg_*`. Two caveats:

- The command path in `mcp.json` is pinned to the default install location
  (`~/.pi/agent/git/github.com/Nowng/superwagui/`). Installing via `npm:` or a
  custom `PI_CODING_AGENT_DIR` requires editing the path in the installed copy.
- Plain pi (built-in MCP, no pi-mcp-adapter) does not read package manifests for
  MCP servers: add the server to `~/.pi/agent/mcp.json` manually instead
  (`pi mcp add spec -- ~/.pi/agent/git/github.com/Nowng/superwagui/bin/spec-mcp.mjs`).

Verify: at the start of a new session you should see the `superwagui:using-superwagui bootstrap` marker injected; or run `node scripts/phase4-demo.mjs` to confirm the full flow; use `pi sw status` to observe state.

### Phase 5 — end-to-end example & decision recording ✅

- `examples/counter-service/` — minimal reproducible demo project (in-memory counter): requirements (4 EARS types) → design → bind specs (4 spec ids) → plan (with spec_ids) → TDD implementation → verify → DONE. Includes `README.md` (manual walkthrough), `RUNLOG.md` (recorded real-run output), `build-store.ts` (store builder for the manual path)
- `sw record design|specs|plan|review` — records upstream decisions as auditable decision events; gates (has_approved_design, specs_bound, plan_has_spec_ids, review_done) consume these. `--store` is optional: verifies spec ids / plan bindings against a real store
- `node scripts/phase5-demo.mjs` — automated end-to-end demo: gate breakpoint, TDD red/green, store build, verify (tests + citations + drift), state machine reaches DONE; outputs `PHASE5 DEMO PASS`

Known limitations:
- The skills' MCP write path and the `sw record` CLI decision recording are two parallel tracks — when taking the MCP path, you must additionally run `sw record` yourself to satisfy the gates

### Phase 6 — reverse path (code → specs) ✅

- `docs/specs/11-REVERSE-PATH.md` — full-picture document for the reverse path: scan → mine → seed → review → confirm → handoff to forward; unknown discipline and known limitations
- `packages/skills/sw-reverse/SKILL.md` — reverse skill (trigger conditions/inputs/outputs/failure behavior)
- `examples/reverse-demo/` — reproducible demo: target codebase (4 functions), mined candidates (3 verified + 1 broken digest), rework payload, plan.json, README (manual walkthrough + handoff points + rework discipline)
- `node scripts/phase6-demo.mjs` — automated demo: scan → seed (broken falls to unknown) → review confirm (gate rejects unknown→confirmed) → rework → lifecycle handoff → verify/coverage/dossier; outputs `PHASE6 DEMO PASS`

Known limitations:
- Mining (facts → EARS candidates) is the host model's job; the repo provides the schema, verification, and baked demo artifacts, not an LLM mining pipeline

### Phase 7 — multi-harness & polish ✅

- `sw help` / `sw doctor` — subcommand listing + approximate suggestions for unknown subcommands; doctor diagnoses session/store/facts/gate/unknown pool and gives actionable hints; corrupted session files get actionable errors
- `sw fastpath` — records decisions to skip the full process under strict criteria (durable reason; scope must not intersect cited sources); `sw-fast-path` skill (trigger conditions/inputs/outputs/failure behavior)
- Multi-harness templates: `extensions/claude-code/` (SessionStart hook template), `extensions/cursor/` (rules + MCP template); see `docs/specs/12-MULTI-HARNESS.md` for the support matrix and limitations
- Performance: `scripts/perf-large-repo.mjs` (timing for scan/seed/verify/coverage/drift on a synthetic large repo); baseline `docs/perf/baseline.json` (non-enforcing gate)
- `CONTRIBUTING.md` — development guide (iron rules, commands, workflow, testing conventions)

Known limitations:
- Claude Code / Cursor integration is template-only, not e2e-tested in this environment (06 §6.5)
- Perf baselines are machine-dependent; comparisons require the same `--files`/`--fns` conditions