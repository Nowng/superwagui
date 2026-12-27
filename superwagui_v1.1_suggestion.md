# superwagui v1.1 Development Proposal

- **Date**: 2026-12-27
- **Source**: Application assessment after the v1.0 full-scale stress test (tshaipau, 1038 specs / 1038 facts), adopted by the user (2026-12-27)
- **Purpose**: Input document for v1.1 development planning; the items below define the planning scope baseline

---

## 1. What v1.0 did well (keep, don't touch)

1. **Gate enforcement actually works**: All 3 expected gates blocked in the G1 test; 1038-specs bulk confirm and verify caught real problems (the B-1 drift false positive was found by the stress test and fixed).
2. **The reverse path scales**: 1038 facts → candidates → seed → bulk confirm → coverage 1038/1038, completed in sub-second time.
3. **The MCP tool surface is agent-friendly**: W-5 SpecNode schema exposure, negative cases returning isError=true, 1:1 workflow correspondence with the CLI.
4. **Zero-dep bundle + bootstrap**: Installable from a bare clone; graceful degradation (prompts instead of crashing when node_modules is missing).
5. **Audit trail**: events.jsonl is append-only; override/fastpath require --by/--reason.
6. **doctor/status for quick orientation**: A new session can see the state at a glance.

## 2. Missing features (actually hit during testing)

1. **Review decisions have no undo**: confirm/reject are irreversible via the CLI; the state machine allows confirmed→under_review (rework), but the CLI has no `review undo`/transition command — the only way back is the MCP `swg_spec_transition`; a mistaken bulk confirm cannot be recovered from the CLI side.
2. **Supersede/revision workflow is MCP-only and thin**: The data model supports supersede (supersedes edge) but the CLI has no command; the MCP `swg_spec_transition` is generic (to: string), with no guided "revise spec X replacing Y" flow that automatically creates the edge. A first-class CLI is recommended (e.g. `sw review supersede <id> --replaces <old>`).
3. **Pipeline state tooling is CLI-only**: status/advance/record design|specs|plan/override/fastpath are not in MCP; an MCP-only client (other harnesses) cannot drive the pipeline lifecycle — the largest surface gap for being harness-agnostic.
4. **No incremental/watch scan**: scan covers the whole repo every time; fine for 1038 files, but huge repos have no --changed-since or watch mode; B-3 auto-rescan makes full scan the default behavior — worth monitoring. **(Low priority)**
5. **Plan↔spec binding only has validate**: validate-plan checks structure and cross-checks spec ids on record; there is no view of "which specs are unbound/orphaned in plan" (coverage is code↔spec); plan↔spec coverage is what completes traceability.

(minor) No export/import beyond dossier: dossier can be exported, but there is no round-trip import (re-seeding from a dossier).

## 3. Excess / trimmable

1. **Legacy `facts/facts.json` fallback** (related to W-8/W-9): Transitional compatibility — should be removed after one release cycle to avoid dual-source confusion (the root cause of doctor/coverage asymmetry).
2. **Overlap between CLI and MCP tools**: seed/scan/review exist on both sides — an intentional dual surface, but double the maintenance/testing surface (every behavior fix must be done twice — W-9 was exactly a case where the CLI was fixed but the MCP handler was not); a shared "application service" layer supporting both surfaces is recommended.
3. **`swg_spec_note`/`swg_spec_link`/`swg_spec_query`/`swg_spec_search`**: Four adjacent spec-operation tools; overlap between query vs search is suspicious (the difference is unclear); they should be merged or given clearer descriptions.
4. **fastpath**: Zero usage throughout the stress test; the criteria (trivial changes) are in practice "just do it"; the sw-fast-path skill + CLI + tests are a maintenance burden; keep or cut — a judgment call.
5. **22 skills is too many**: 15 inherited superpowers skills overlap with behaviors modern agents already have (writing-plans, executing-plans...); the pi harness already has plan/execute modes; skill bloat dilutes bootstrap attention; the sw-* (7 of them) are the differentiation; consider trimming inherited skills with no enforcement value.

## 4. Bootstrap-specific suggestions

- **Current state**: `extensions/pi/index.ts` injects the sw-using-superwagui SKILL.md via the context handler, re-arms on session_start/session_compact (BOOTSTRAP_MARKER + timestamp), zero-dep, using the bundled bin/sw.mjs.
- **Gap/suggestion**: No repo-awareness — does not detect whether the repo is superwagui-managed (does the store exist?), and does not show a `sw doctor`/current-state hint at session start. Suggest adding a "state snapshot" line to the bootstrap (e.g. "pipeline: IDLE, store: N specs, next: CLARIFYING") so the agent can orient immediately; note that bootstrap runs in every session (including repos that are not this project) — it must be cheap/gated (only when .superwagui/ or a store is detected).

## 5. Overall verdict + Top 3 suggestions

The core functionality (enforced pipeline + spec store with citations/digests + review governance) is solid and battle-tested by the 1038-spec stress test; the rough edges were mostly path/facts resolution inconsistencies (already fixed) and CLI/MCP asymmetry (a systemic theme).

Top 3:
1. **Unify CLI/MCP on a shared service layer** (eliminate W-9-class bugs — the same behavior fixed twice)
2. **Add rework/supersede/undo to the CLI**
3. **Expose the pipeline lifecycle via MCP** (or explicitly document that MCP is spec-store-only and the pi CLI is the pipeline driver)

---

*This file is a planning input; the concrete design is governed by the output of the DESIGN stage of the superwagui pipeline (docs/superwagui/specs/).*
