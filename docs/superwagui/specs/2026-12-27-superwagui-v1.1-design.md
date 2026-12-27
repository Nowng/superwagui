# superwagui v1.1 Design — Shared Service Layer & Governance Surface Completion

- **Date**: 2026-12-27
- **Input**: `superwagui_v1.1_suggestion.md` (v1.0 stress-test assessment, adopted by the user on 2026-12-27)
- **Status**: Approved (2026-12-27) and shipped as v1.1.0
- **Architecture decision**: Approach A (shared service layer) — chosen by the user (2026-12-27)

## Intent and why

The v1.0 full-scale stress test (tshaipau, 1038 specs) validated the core value: enforced pipeline, spec store (citations/digests), review governance. The rough edges hit in practice fall into two classes:

1. **Path/facts resolution inconsistencies** — already fixed in v1.0.x (W-8/W-9, B-2/B-3), but the fixes were made twice, once on each of the CLI and MCP sides (the W-9 lesson: the CLI was fixed, the MCP handler was not).
2. **CLI/MCP asymmetry** — review is irreversible, the pipeline lifecycle is CLI-only, spec operations are duplicated across both surfaces.

v1.1's goal is to eradicate the systemic cost of class 1 (shared service layer), fill the governance gaps of class 2 (rework/supersede, pipeline via MCP, plan↔spec coverage), and execute the adjudicated items (fastpath removal, skill pruning, legacy path retirement, bootstrap snapshot).

## Goals

1. **Shared application service layer**: CLI and MCP both become thin shells, each behavior implemented exactly once (excess #2; eradicate W-9-class bugs)
2. **Reversible review**: `rework` (undo confirm/reject) and a guided `supersede` CLI (missing #1, #2)
3. **Pipeline lifecycle exposed via MCP**: status/advance/record (missing #3; harness-agnostic)
4. **Plan↔spec binding coverage view** (missing #5)
5. **Unify the facts path**: remove the legacy `facts/facts.json` fallback (excess #1)
6. **Clarify the tool surface**: make the query vs search descriptions explicit (excess #3)
7. **Execute adjudicated items**: fastpath removal (excess #4), skill pruning 22→15 (excess #5)
8. **Bootstrap state snapshot**: gated, cheap, repo-aware (proposal §4)

## Non-goals

- Incremental/watch scan (missing #4) → deferred to v1.2 (already marked low priority in the assessment; B-3 auto-rescan has alleviated the pain point)
- Dossier round-trip import (minor item, not adopted)
- New harness support, GUI, new language runtimes
- Exposing `override` via MCP (kept CLI-only — the `--by/--reason` human friction is by design)
- Modifying the wagui/superpowers upstream source trees (repo/ is for reference only)

## Anti-goals

- Do not weaken gate enforcement (all gates stay enforced in the service layer)
- Do not break the audit trail (events.jsonl append-only, the `--by/--reason` convention)
- Do not break the zero-dep bundle (`bin/sw.mjs`, `bin/spec-mcp.mjs` esbuild) or the `pi install git:...` install flow
- The service layer must not become a new monolith: argument parsing, exit codes, and stdout formatting stay in each surface's thin shell

## Constraints

- The zero-dep bundle must continue to hold (esbuild, node builtins only; QuickJS compatibility for pi extensions)
- All existing tests stay green (430/430 baseline; tests for trimmed features are removed along with the features, and new behavior must have new tests — TDD)
- MIT license compatible (wagui + superpowers lineage)
- No import cycles between packages
- The upgrade path for installed clones (git pull) must not be broken

## Approach (chosen: A)

**A. Shared service layer (chosen)**: A new package `packages/app-service` holds Pipeline/session/gates/state-machine (moved in from orchestration) + SpecService (store operations, facts resolution, scan, verify gates) + PlanCoverage (WS4). Dependencies: `@superwagui/core` (shared types: PipelineState/GateId/TaskBinding, etc.) and `@superwagui/spec-core` (store implementation) — core is a pure types package, so depending on it does not create a cycle (core does not depend on app-service). `orchestration/cli.ts` and `spec-mcp/server.ts` become thin shells (parsing + schema + service calls).

**WS1 scope definition**: The service layer receives "logic shared by both surfaces." CLI-only one-shot commands (`seed`, `validate-specs`, `validate-plan`, `dossier`, `doctor`) stay in the CLI thin shell and call the orchestration modules directly — they have no MCP counterpart, and moving them into the service would be over-abstraction. "Thin shell" means parsing/routing/exit codes, not "all logic must go into the service." Coverage (WS4) belongs to the PlanCoverage service, not SpecService.
- Trade-off: Pay for one large refactor now; in exchange, remove the root cause of dual-surface maintenance, and missing #3 no longer requires spec-mcp→orchestration coupling to work.

**B. Keep both surfaces + document the boundary (rejected)**: Document MCP as spec-store-only, with the pipeline driven by the pi CLI. Zero refactoring, but W-9-class costs remain and missing #3 is downgraded to a documentation note — the user has explicitly chosen A.

**C. spec-mcp directly imports the orchestration Pipeline (rejected)**: Creates spec-mcp→orchestration coupling, the CLI implementation is still duplicated, and excess #2 remains unresolved.

## Workstreams

### WS0 — Pre-refactor cleanup (pure deletions, done first: the moved surface gets smaller)

**Excess #4 — fastpath removal**
- Remove: the `sw fastpath` CLI command, `packages/skills/sw-fast-path/`, session ctx `fastPaths` field handling, related gate branches, tests
- Old session.json files containing `fastPaths` → tolerated (ignored), no error
- Rationale: Zero usage throughout the stress test; the criteria are in practice "just do it"; maintenance cost outweighs the value

**Excess #1 — legacy facts path retirement**
- Remove doctor's `facts/facts.json` fallback; scan/coverage/verify only recognize `.superwagui/facts.json`
- If the legacy file exists and the new path does not → prompt "run `sw scan` to migrate" (do not read automatically, do not move automatically)
- Rationale: W-8/W-9 established the new path one release cycle ago; the dual source is the root cause of doctor/coverage asymmetry

**Excess #5 — skill pruning (22→15) — my judgment, the gate can correct it**
- Remove the 6 inherited skills that overlap with the harness / sw-*:
  - `executing-plans`, `writing-plans` (responsibilities covered by `sw-plan-with-specs`)
  - `subagent-driven-development`, `dispatching-parallel-agents` (covered by the harness's acp_delegate)
  - `using-superpowers` (the bootstrap already injects `sw-using-superwagui`)
  - `verification-before-completion` (responsibilities covered by `sw-verify-before-finish`)
- Keep: `brainstorming`, `test-driven-development`, `systematic-debugging`, `writing-skills`, `using-git-worktrees`, `finishing-a-development-branch`, `receiving-code-review`, `requesting-code-review`, `diagnosing-superpowers` + the 7 sw-*
- After removal, grep all remaining skills/docs/bootstrap references and update them

### WS1 — Shared service layer (excess #2; the foundation for WS2–WS4)

- New package `packages/app-service` (depends on @superwagui/core types + spec-core):
  - **PipelineService**: session read/write, advance, record design|specs|plan|review, override, status/legalNext — moved in from `packages/orchestration` (Pipeline, session store, gates, state-machine)
  - **SpecService**: store operations (get/query/search/upsert/confirm/reject/transition/link/note, bulk), facts resolution (W-9 rules: `--out` location takes priority, `.superwagui/facts.json` as default), scan, factsAreStale auto-rescan, verify's three gates (tests/citations/drift)
  - **PlanCoverage** (used by WS4)
- `orchestration/cli.ts`: argument parsing, flags, exit codes, stdout formatting — all kept, the implementation changes to service calls
- `spec-mcp/server.ts`: zod schemas, MCP response formats — kept, handlers change to service calls
- **Behavior equivalence**: Existing tests (except those removed by WS0) must pass unchanged; any output change is a bug
- Left to the builder: the exact file-move list, re-export shims, package naming details (constraint: no import cycles)

### WS2 — Reversible review (missing #1, #2)

Technical facts (verified): In spec-core's `LEGAL_TRANSITIONS`, both `confirmed→under_review` and `unknown→under_review` are legal edges; the reject implementation is a transition to `unknown` (cli.ts review reject); `canTransition` has no additional gate for to=under_review. superseded/deleted are terminal states.

**`sw review rework <id> --by <who> [--note <reason>]`** (`--by` required — audit trail philosophy)
- confirmed|unknown → under_review (via the existing `store.transition()`, the audit event is recorded automatically)
- Covered scenarios: a mistaken bulk confirm, a change of heart after reject
- superseded cannot be reworked (terminal state) — the remedy path is a reverse supersede operation or a new spec, explained in the docs
- MCP counterpart: `swg_review_rework` (naming left to the builder, keeping the swg_ prefix convention)

**`sw review supersede <old-id> --from <new.md> --by <who> [--note <reason>]`** (`--by` required, consistent with rework — supersede also changes governed state)
- Guided flow (completed in one command, all gates satisfied):
  1. Create the new spec from `<new.md>` (status: generated)
  2. `store.link(oldId, { type: "supersedes", to: newId })` — the successor edge hangs on old, field name `to` (spec-core `SpecEdgeSchema`, spec.ts:56; fixture: store.test.ts:127); satisfies `canTransition`'s `missing_successor_edge` gate
  3. `store.transition(oldId, "superseded", { by, note })` — the gate requires the supersedes edge + review event; the guided flow satisfies all of them
  4. The new spec automatically transitions `generated→under_review` (legal edge, no additional gate), entering the queue
- The `--from` file format = the existing spec markdown (frontmatter + body); inline quick revision (--title/--statement) is left to the builder to decide whether to add
- MCP counterpart: `swg_review_supersede`

### WS3 — Pipeline lifecycle via MCP (missing #3)

- New MCP tools (via PipelineService, gates enforced as usual):
  - `swg_pipeline_status` (state, legalNext, blocked)
  - `swg_pipeline_advance` (to state)
  - `swg_pipeline_record` (what: design|specs|plan|review; parameters aligned with the CLI flags)
- **Session/store resolution rules** (eliminate CLI/MCP asymmetry — apply the W-9 principle to session): All three tools accept an optional `root` parameter (default cwd); session resolves to `<root>/.superwagui/session.json`, and store resolution goes through SpecService's W-9 rules (the same implementation). `swg_store_open` is kept as a convenience mechanism, but the pipeline tools do not depend on it — explicit per-call resolution, avoiding module-level state coupled to harness lifecycle
- **Deliberately not exposed**: `override` (CLI-only, human friction is by design), fastpath (removed in WS0)
- Effect: MCP-only clients (other harnesses) can drive the full lifecycle; pi CLI behavior is unchanged

### WS4 — Plan↔spec coverage (missing #5)

- `sw plan coverage [--store <root>]` + MCP `swg_plan_coverage`
- **Plan source**: session ctx's `tasks` (the TaskBinding[] written by `record plan`)
- **No session / no plan**: fail loudly with "no plan recorded — run `sw record plan` first" + non-zero exit code (MCP returns isError) — do not output an empty result (loud-failure philosophy)
- Output in two directions:
  - **unbound**: specs in the store not referenced by any plan task's `spec_ids` (possibly missed bindings). Exclude `deleted`/`superseded` (terminal states do not require binding); all other statuses are counted, but **grouped and labeled by status** (generated unbound = possibly normal; confirmed unbound = a real gap)
  - **orphaned**: spec ids referenced by plan tasks but not present in the store (criterion: the id is not in the store, any status)
- Read-only view; completes plan↔spec traceability in addition to code↔spec (the existing coverage)

### WS5 — Tool surface clarification (excess #3)

Investigation conclusion (verified in `server.ts`): `swg_spec_query` = structured filtering (status/type/nature/missingEvidence); `swg_spec_search` = full-text/substring search. **The two have different semantics; they are not overlapping**.
- Decision (my judgment): **Do not merge** (merging would make the schema more complex with no benefit); rewrite the two descriptions to make the difference explicit (structured filter vs full-text search), and add a sentence of selection guidance to the sw-using-superwagui skill doc
- `swg_spec_note`/`swg_spec_link` stay separate (different operations: annotation vs edge)

### WS6 — Bootstrap state snapshot (proposal §4)

- `extensions/pi/index.ts`: when the workspace has `.superwagui/` (session.json or store) detected, add one line to the injected context:
  `superwagui: pipeline <STATE>, store: <path> (<N> specs)`
- **No legalNext included**: session.json only stores `{state, ctx}`, and the extension cannot import workspace packages or spawn the CLI — duplicating the state table in the extension would be a third copy of the transition logic (exactly the W-9-class drift this design aims to eradicate). legalNext is provided by `sw status`/`swg_pipeline_status`; the snapshot is a pointer, not a full status
- **Cheap + gated**: read session.json directly (no CLI spawn); spec count = directory file count (no store parsing); zero extra output for non-superwagui repos
- Zero-dep and QuickJS compatibility maintained; the session_start/session_compact re-arm mechanism unchanged

## Phasing (suggested order)

| Phase | Content | Rationale |
|-------|------|------|
| 0 | WS0 (fastpath removal, legacy path, skill pruning) | Pure deletions — the moved surface gets smaller |
| 1 | WS1 (service layer) | The foundation; after this, every new surface is build once, expose twice |
| 2 | WS2 (rework/supersede + MCP counterparts) | The highest-frequency governance gap |
| 3 | WS3 (pipeline MCP) + WS4 (plan coverage) | New surfaces, built directly on the service |
| 4 | WS5 (descriptions) + WS6 (bootstrap snapshot) + docs/release notes | Finishing |

## Verification (Definition of Done)

1. `pnpm test` fully green (baseline 430 minus WS0-removed tests, plus new tests); typecheck clean
2. Bundle rebuild, zero-dep verification (bare clone smoke)
3. **tshaipau re-stress**: seed → bulk confirm → `rework` a few entries → `supersede` one entry → `plan coverage` → verify fully green. tshaipau = GitHub `Nowng/tshaipau` (external repo, can be re-cloned to /tmp); if unreachable, the alternative = use the in-repo fixture corpus or a synthetic stress corpus (generate hundreds of specs + facts) to run the same sequence
4. **Installed-clone drill**: `pi install git:...` → the MCP tools list includes the new pipeline/review tools; the bootstrap snapshot appears in superwagui-managed sessions and does not appear in unrelated repos
5. **W-9 regression probe**: any behavior fix (e.g. the rework gate) takes effect on both the CLI and MCP sides at the same time — a direct verification of the shared service

## Left to the builder

- The exact file layout for app-service (constraint: no cycles; shims allowed)
- Supersede edge direction details (defer to the `canTransition` gate + existing fixtures)
- The session schema's tolerance mechanism for the removed `fastPaths` field
- The exact flag names for rework/supersede (this doc gives a proposal)
- MCP tool naming details (keep the `swg_` prefix)
- The counting implementation for the bootstrap snapshot

## Open judgment calls (please confirm with the user at DESIGN_REVIEW)

1. **Cut fastpath** (excess #4) — the adoption list includes it, but this removes existing functionality, so explicit confirmation is needed
2. **The list of 6 skills for pruning** (excess #5) — my specific suggestion; can be adjusted
3. **Defer missing #4 to v1.2** — confirm
4. **WS5: change descriptions instead of merging tools** — my judgment
