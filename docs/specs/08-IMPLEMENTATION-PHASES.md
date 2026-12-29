# 08. Implementation Phases

This project is implemented in phases; each phase has clear deliverables and acceptance criteria.
The coding agent must proceed **in phase order**, and may move to the next phase only after completing the current phase and passing its acceptance.

## Phase 0: Project Skeleton and Documentation Landing

**Goal**: Establish a working repo skeleton and bring this spec directory into the project.

**Work items**:
1. Initialize a pnpm workspace / TypeScript project.
2. Create empty shells for `packages/orchestration`, `packages/skills`, and `packages/core`.
3. Add LICENSE (MIT), root README, and basic CI (at minimum able to run `pnpm install` and an empty test).
4. Place this spec documentation in `docs/specs/` or an equivalent location.
5. Decide and document the integration strategy with superpowers / wagui (dependency or vendor).

**Deliverables**:
- A repo that clones successfully and where `pnpm install` succeeds
- A directory structure matching the minimal version in `07-DIRECTORY-STRUCTURE.md`
- A root README explaining the project goal and the current phase

**Acceptance**: See `09-ACCEPTANCE-CRITERIA.md` Phase 0.

---

## Phase 1: Pipeline State Machine + Basic Gates

**Goal**: Implement the Orchestration core so the system "knows which stage it is in."

**Work items**:
1. Implement the state machine (state definitions, legal transitions, rejection of illegal transitions).
2. Implement the main gates:
   - `has_approved_design`
   - `specs_bound`
   - `plan_has_spec_ids`
   - `tests_pass` (interface may come first)
   - `no_blocking_drift` (interface may come first)
3. Implement the `spwg-pipeline-status` skill (able to report the current status and blocking reasons).
4. Unit tests covering state transitions and gate logic.

**Deliverables**:
- `packages/orchestration` is testable
- `spwg-pipeline-status` is usable
- Tests pass

**Acceptance**: See the Phase 1 acceptance criteria.

---

## Phase 2: Spec Binding and Mandatory Plan Association

**Goal**: Connect the Design → Spec Store → Plan (tasks carrying spec_ids) line.

**Work items**:
1. Integrate wagui's Spec Store opening and basic CRUD (at minimum upsert / get / query).
2. Implement `spwg-bind-design-to-specs`:
   - Input: design
   - Output: `spec_ids[]`
3. Implement `spwg-plan-with-specs`:
   - Enforce that every task contains `spec_ids`
   - Validate after generation
4. Wire the above skills into the SPEC_BINDING and PLANNING phases of the state machine.
5. Test: given a simple design, be able to produce specs and a legal plan.

**Deliverables**:
- Working bind and plan wrapper skills
- An integration test or script demonstration

**Acceptance**: See Phase 2.

---

## Phase 2.5: Vendor + Built-in swg_* MCP Server + Skills Intake (Direction Correction)

**Goal**: The user installs only one package, superwagui (no longer installing superpowers / wagui).

**Work items**:
1. Vendor wagui core as `packages/spec-core`; vendor wagui mcp as `packages/spec-mcp`, with tools renamed `wg_*` → `swg_*` (zero modifications to the core state machine and confirmed gate).
2. Bring the superpowers skills into `packages/skills/` (9 superpowers-derived skills remain after v1.1 pruning, plus 6 `spwg-*` pipeline skills added by superwagui), removing leftover `superpowers:` references.
3. Switch the demo and skill contracts to the built-in server; `NOTICE.md` states dual-upstream MIT attribution.

**Acceptance**: See `docs/superwagui/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`.

---

## Phase 3: Verification Gates (Citation + Drift + Tests)

**Goal**: Enforce verification runs before completion, with failures able to block.

**Work items**:
1. Implement `spwg-verify-before-finish`:
   - Invoke tests
   - Invoke `swg_verify_citations`
   - Invoke `swg_check_drift`
   - Summarize pass/fail and repair suggestions
2. Wire this skill into the gates before VERIFYING and FINISHING.
3. Implement a simple override logging mechanism (humans can force a pass, but must leave a reason).
4. Test: when drift exists, verify that entering DONE is impossible.

**Deliverables**:
- The enforced verification flow works
- Clear messages on failure

**Acceptance**: See Phase 3.

---

## Phase 4: Bootstrap and Automated Triggers

**Goal**: Reduce manual reminders so new sessions and new requests automatically enter the correct flow.

**Work items**:
1. Implement the `spwg-using-superwagui` bootstrap skill.
2. Implement SessionStart / extension registration for at least one major harness (pi recommended first).
3. When a "new development request is detected," automatically suggest or force entry into CLARIFYING.
4. Document the installation method for each harness.
5. Manual or automated test: does a new session load the correct rules?

**Deliverables**:
- An installable version on at least one harness
- Installation and verification instructions

**Acceptance**: See Phase 4.

---

## Phase 5: Full Flow Wiring and Examples

**Goal**: Run one complete "new feature development" happy path through, and leave a repeatable example.

**Work items**:
1. Pick a small example (e.g., a simple auth or counter service).
2. Walk the full line: requirements → design → bind specs → plan → TDD implementation → verify → finish.
3. Fix the breakpoints discovered along the way.
4. Place the example and its execution log into `examples/`.
5. Update the root README to explain how to complete one development with superwagui.

**Deliverables**:
- A reproducible end-to-end example
- Updated usage documentation

**Acceptance**: See Phase 5.

---

## Phase 6: Reverse Path and Enhancements (Completed 2026-12-26)

**Goal**: Support extracting specs from existing code and bringing them into the same pipeline.

**Work items**:
1. Integrate the wagui reverse / scan flow.
2. Define how to enter the formal development flow after Reverse completes.
3. A reverse demonstration on at least one small codebase.
4. Enhance coverage reports and dossier export (if time permits).

**Deliverables**:
- Reverse path documentation and demonstration
- Explanation of how it connects with the forward flow

---

## Phase 7: Multi-Harness and Polish (Completed 2026-12-26)

- Support more coding agents (Claude Code, Cursor, etc.)
- Improve fast path determination (the fast path was later removed in v1.1 WS0)
- Better error messages and diagnostic skills
- Performance and large-repo testing
- Community documentation and contribution guide

## Execution Rules (For the Coding Agent)

1. **Do only one Phase at a time**.
2. Only start the next Phase after completing the current Phase's acceptance criteria.
3. At the end of each Phase, update the root README (usage / progress) so it reflects the shipped state.
4. If a contradiction in the spec is found, first record the issue and propose a change, rather than silently deviating from the spec.
5. Prioritize the correctness of gates and the state machine, then pursue more features.
