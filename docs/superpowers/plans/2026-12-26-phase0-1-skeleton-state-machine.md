# superwagui Phase 0+1: Workspace Skeleton, Pipeline State Machine & Gates — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the superwagui pnpm workspace (MIT, TypeScript) and implement the orchestration pipeline state machine, its 7 gate interfaces, the Pipeline facade with audit log, and the `sw-pipeline-status` skill — with unit tests proving illegal transitions and unmet gates are refused.

**Architecture:** Two packages: `packages/core` (pure types only) and `packages/orchestration` (state machine data + `canAdvance`, gate registry, `Pipeline` class, tiny status CLI). State persistence is a JSON session file (`.superwagui/session.json` in the working cwd) — builder's choice recorded here because the design doc left persistence open. wagui is NOT touched or imported in this plan (Phase 2 wires the store).

**Tech Stack:** Node ≥22, pnpm workspaces, TypeScript ~5.x (strict), vitest, tsx for running the CLI. No other dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-superwagui-design.md` (approved design, approach C). Idea specs: `docs/specs/00-README.md` … `docs/specs/10-CODING-AGENT-INSTRUCTIONS.md`.

## Global Constraints

- MIT license only; no GPL-incompatible dependencies. Root `LICENSE` must exist (Phase 0 acceptance).
- Never modify wagui core's state machine or confirmed gate. wagui is not a dependency in this plan.
- `repo/` (upstream reference trees) must stay out of git — root `.gitignore` includes `/repo/`, `/node_modules/`, `/dist/`, `/.superwagui/`.
- Generated run artifacts live under the working cwd (`.superwagui/`), never inside upstream packages.
- `spec_ids` are first-class: a task with empty `spec_ids` can never advance `PLANNING → READY_TO_IMPLEMENT`.
- Gate failure = refuse the transition, return a clear error, no side effects (hard track). The agent must never be able to claim DONE through this API without passing gates.
- Upstream API/doc mismatches resolve in favor of source code; note the delta (n/a until Phase 2).
- Package names: `@superwagui/core`, `@superwagui/orchestration`. Root package name `superwagui` (private).

## Review Focus

Input classes / failure modes the spec implies but that are easy to get wrong — each is pinned by a named test in the owning task:

1. `advance()` that fails a gate must not mutate state or write an audit success event (no partial transitions). — pinned in Task 5 `refuses transition when gate fails: state and audit unchanged`.
2. An empty `tasks` array is a vacuous truth for `plan_has_spec_ids` — it must FAIL, not pass. — pinned in Task 4 `plan_has_spec_ids fails on empty tasks array`.
3. Reject loops: `DESIGN_REVIEW → CLARIFYING → DESIGN_REVIEW` may repeat many times; the machine must not exhaust or deadlock. — pinned in Task 3 `reject loop is repeatable`.
4. Overrides: a failed `citations_ok`/`no_blocking_drift` passes ONLY with a matching `OverrideRecord`; the override must appear in the audit log. — pinned in Task 5 `DONE blocked without override; override recorded in audit`.
5. After a blocked `advance()`, `status()` must report the blocked target with gate id + reason — the pipeline must answer "why can't I advance". — pinned in Task 5 `status() lists blockers after refused transition`.

---

### Task 1: Workspace skeleton, license, docs layout, git init

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `LICENSE`, `README.md`
- Move: `ideas/*.md` → `docs/specs/*.md` (10 files + any others present)
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`
- Create: `packages/orchestration/package.json`, `packages/orchestration/tsconfig.json`, `packages/orchestration/src/index.ts`
- Create: `tests/smoke.test.ts`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: workspace where `pnpm install` and `pnpm test` (vitest) run from the repo root; `@superwagui/core` and `@superwagui/orchestration` importable via workspace protocol; all later tasks assume `packages/core/src/index.ts` and `packages/orchestration/src/index.ts` exist.

- [ ] **Step 1: git init + baseline commit**

Run: `git init && git add ideas docs .gitignore` — but first create `.gitignore` with exactly:
```
node_modules/
dist/
/repo/
/.superwagui/
```
Then `git add -A && git commit -m "chore: baseline import of idea specs and design docs"`.

- [ ] **Step 2: Move idea specs into docs/specs/**

Run: `mkdir -p docs/specs && git mv ideas/* docs/specs/ && rmdir ideas`
Then update the two references in `docs/superpowers/specs/2026-12-26-superwagui-design.md`: `ideas/00` → `docs/specs/00-README.md` style paths (grep for `ideas/` and fix each occurrence). Commit: `docs: relocate idea specs to docs/specs/`.

- [ ] **Step 3: LICENSE + README**

`LICENSE`: standard MIT text, copyright `superwagui contributors`, year 2026.
`README.md`: one-paragraph project summary (superpowers process discipline + wagui spec truthfulness under one enforced pipeline), links to `docs/specs/` and `docs/superpowers/specs/`, a "Progress" checklist mirroring `docs/specs/09-ACCEPTANCE-CRITERIA.md` phases 0–7 (Phase 0/1 unchecked for now). Commit: `docs: add MIT license and project README`.

- [ ] **Step 4: Root workspace config**

`package.json`:
```json
{
  "name": "superwagui",
  "private": true,
  "type": "module",
  "scripts": { "test": "vitest run", "typecheck": "tsc -b packages/core packages/orchestration" },
  "devDependencies": { "typescript": "~5.7.0", "vitest": "~2.1.0" }
}
```
`pnpm-workspace.yaml`: `packages: ["packages/*"]`.
`tsconfig.base.json`: `"strict": true, "target": "ES2022", "module": "NodeNext", "moduleResolution": "NodeNext", "declaration": true, "outDir": "dist"`, `skipLibCheck: true`.
Run `pnpm install`. Expected: succeeds, creates lockfile.

- [ ] **Step 5: Package shells**

`packages/core/package.json`: name `@superwagui/core`, `type: module`, `"exports": { ".": "./src/index.ts" }`, devDep typescript, `"private": true` is NOT set (it's a library package). Same pattern for `@superwagui/orchestration` with a dependency on `workspace:*` for `@superwagui/core`. Each package `tsconfig.json` extends `../../tsconfig.base.json` with `include: ["src"]`. `packages/core/src/index.ts` and `packages/orchestration/src/index.ts`: empty files with a comment `// populated in Task 2 / Task 3`.

- [ ] **Step 6: Smoke test passes**

`tests/smoke.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
describe('workspace', () => { it('runs vitest', () => { expect(1 + 1).toBe(2); }); });
```
Run: `pnpm test` — Expected: PASS (1 test). Commit: `chore: add pnpm workspace skeleton with core and orchestration packages`.

---

### Task 2: Core types (`@superwagui/core`)

**Files:**
- Create: `packages/core/src/types.ts`
- Modify: `packages/core/src/index.ts` (re-export `./types`)
- Test: `tests/core-types.test.ts`

**Interfaces:**
- Consumes: nothing beyond Task 1 shell.
- Produces (exact names used by every later task):
  - `type PipelineState = 'IDLE' | 'CLARIFYING' | 'DESIGN_REVIEW' | 'SPEC_BINDING' | 'PLANNING' | 'READY_TO_IMPLEMENT' | 'IMPLEMENTING' | 'VERIFYING' | 'REVIEWING' | 'FINISHING' | 'DONE'`
  - `type GateId = 'has_approved_design' | 'specs_bound' | 'plan_has_spec_ids' | 'tests_pass' | 'citations_ok' | 'no_blocking_drift' | 'review_done'`
  - `interface GateOutcome { passed: boolean; reason?: string }`
  - `interface TaskBinding { task_id: string; title: string; files: string[]; spec_ids: string[]; verification: string }`
  - `interface OverrideRecord { gate: GateId; by: string; reason: string; at: string }`
  - `interface PipelineContext { designApproved: boolean; specIds: string[]; tasks: TaskBinding[]; testsPassed?: boolean; citationsPassed?: boolean; driftPassed?: boolean; reviewDone?: boolean; overrides: OverrideRecord[]; specExists?: (id: string) => boolean }`
  - `interface AuditEvent { type: string; at: string; detail?: Record<string, unknown> }`
  - `type TransitionResult = { ok: true; from: PipelineState; to: PipelineState } | { ok: false; code: string; message: string; current: PipelineState }`
  - `type TransitionErrorCode = 'ILLEGAL_TRANSITION' | 'GATE_BLOCKED'`

- [ ] **Step 1: Write the failing test** `tests/core-types.test.ts`

Import all types + construct one valid `PipelineContext` (`designApproved: true, specIds: ['s1'], tasks: [], overrides: []`) and one `TransitionResult` of each variant; assert `Object` construction and that `tasks[0]` satisfies `TaskBinding` shape via property access. (Type-only test; it fails first because the module doesn't exist.)

- [ ] **Step 2: Run test to verify it fails** — Run: `pnpm test tests/core-types.test.ts` — Expected: FAIL, "Cannot find module '@superwagui/core'".

- [ ] **Step 3: Implement `packages/core/src/types.ts`** — declare the exact types above; re-export from `index.ts` (`export * from './types'`).

- [ ] **Step 4: Run test to verify it passes** — Run: `pnpm test tests/core-types.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit** — `git add packages/core tests/core-types.test.ts && git commit -m "feat(core): pipeline context, gate, audit, and transition types"`.

---

### Task 3: Pipeline state machine data + `canAdvance`

**Files:**
- Create: `packages/orchestration/src/state-machine.ts`
- Modify: `packages/orchestration/src/index.ts` (re-export)
- Test: `tests/orchestration/state-machine.test.ts`

**Interfaces:**
- Consumes: `PipelineState` from `@superwagui/core`.
- Produces:
  - `const PIPELINE_STATES: PipelineState[]` (declaration order: IDLE, CLARIFYING, DESIGN_REVIEW, SPEC_BINDING, PLANNING, READY_TO_IMPLEMENT, IMPLEMENTING, VERIFYING, REVIEWING, FINISHING, DONE)
  - `const LEGAL_TRANSITIONS: Record<PipelineState, PipelineState[]>` — exactly:
    IDLE→[CLARIFYING]; CLARIFYING→[DESIGN_REVIEW]; DESIGN_REVIEW→[SPEC_BINDING, CLARIFYING]; SPEC_BINDING→[PLANNING]; PLANNING→[READY_TO_IMPLEMENT]; READY_TO_IMPLEMENT→[IMPLEMENTING]; IMPLEMENTING→[VERIFYING]; VERIFYING→[REVIEWING, IMPLEMENTING]; REVIEWING→[FINISHING, VERIFYING]; FINISHING→[DONE]; DONE→[]
  - `function canAdvance(from: PipelineState, to: PipelineState): boolean`
  - `function legalNext(from: PipelineState): PipelineState[]`

- [ ] **Step 1: Write the failing test** `tests/orchestration/state-machine.test.ts`

Cases (vitest `describe('canAdvance')`):
- forward edges: `('IDLE','CLARIFYING')` true, `('SPEC_BINDING','PLANNING')` true, `('FINISHING','DONE')` true
- skip/reject: `('IDLE','PLANNING')` false, `('CLARIFYING','SPEC_BINDING')` false, `('IDLE','DONE')` false
- reject + fallback edges: `('DESIGN_REVIEW','CLARIFYING')` true, `('VERIFYING','IMPLEMENTING')` true, `('REVIEWING','VERIFYING')` true
- terminal: `('DONE','IDLE')` false; `LEGAL_TRANSITIONS.DONE` is `[]`
- reject loop repeatability: for i in 1..5: `canAdvance('DESIGN_REVIEW','CLARIFYING')` and `canAdvance('CLARIFYING','DESIGN_REVIEW')` both true
- `legalNext('VERIFYING')` deep-equals `['REVIEWING','IMPLEMENTING']`

- [ ] **Step 2: Run test to verify it fails** — Run: `pnpm test tests/orchestration/state-machine.test.ts` — Expected: FAIL, module missing.

- [ ] **Step 3: Implement** `packages/orchestration/src/state-machine.ts` with the exact constants above; re-export from `src/index.ts`.

- [ ] **Step 4: Run test to verify it passes.**

- [ ] **Step 5: Commit** — `feat(orchestration): pipeline state machine transitions incl. reject/fallback edges`.

---

### Task 4: Gate registry + 7 gate implementations

**Files:**
- Create: `packages/orchestration/src/gates.ts`
- Modify: `packages/orchestration/src/index.ts` (re-export)
- Test: `tests/orchestration/gates.test.ts`

**Interfaces:**
- Consumes: `GateId, GateOutcome, PipelineContext, TaskBinding, OverrideRecord` from `@superwagui/core`.
- Produces:
  - `interface Gate { id: GateId; evaluate(ctx: PipelineContext): GateOutcome }`
  - `const GATES: Record<GateId, Gate>`
  - `function evaluateGate(id: GateId, ctx: PipelineContext): GateOutcome`
  - `function evaluateGates(ids: GateId[], ctx: PipelineContext): GateOutcome[]`
  - `const GATE_BY_TARGET: Partial<Record<PipelineState, GateId[]>>` — exactly:
    `SPEC_BINDING: ['has_approved_design']`, `PLANNING: ['specs_bound']`, `READY_TO_IMPLEMENT: ['plan_has_spec_ids']`, `REVIEWING: ['tests_pass']`, `FINISHING: ['review_done']`, `DONE: ['citations_ok', 'no_blocking_drift']`
    (import `PipelineState` from core; note `GATE_BY_TARGET` is defined in `gates.ts`, not `state-machine.ts`)

Gate semantics (all others return `{ passed: false, reason: '...' }` otherwise):
- `has_approved_design`: `ctx.designApproved === true`
- `specs_bound`: `ctx.specIds.length > 0`
- `plan_has_spec_ids`: `ctx.tasks.length > 0` AND every task has `spec_ids.length > 0` AND, only if `ctx.specExists` is provided, every referenced id returns true. (Empty tasks ⇒ fail — Review Focus #2.)
- `tests_pass`: `ctx.testsPassed === true`
- `citations_ok`: `ctx.citationsPassed === true` OR an `OverrideRecord` with `gate: 'citations_ok'` exists (reason mentions override)
- `no_blocking_drift`: `ctx.driftPassed === true` OR matching override record exists
- `review_done`: `ctx.reviewDone === true`

- [ ] **Step 1: Write the failing test** `tests/orchestration/gates.test.ts`

Base helper: `const baseCtx = (): PipelineContext => ({ designApproved: true, specIds: ['s1'], tasks: [{ task_id: 't1', title: 'x', files: [], spec_ids: ['s1'], verification: 'pnpm test' }], overrides: [] });`
Cases:
- `has_approved_design` false when `designApproved: false`; true when true
- `specs_bound` fails on empty `specIds`
- `plan_has_spec_ids` passes on baseCtx; fails with `spec_ids: []` task; **fails on empty `tasks` array** (Review Focus #2: name it `plan_has_spec_ids fails on empty tasks array`); fails when `specExists` provided returns false for a referenced id; passes when `specExists` returns true
- `tests_pass` fails when `testsPassed` undefined
- `citations_ok` passes with override record `{ gate: 'citations_ok', by: 'u', reason: 'r', at: '...' }` even when `citationsPassed` undefined; outcome reason includes 'override'
- `no_blocking_drift` passes with `driftPassed: true`
- `review_done` passes when `reviewDone: true`
- `GATE_BY_TARGET.DONE` deep-equals `['citations_ok', 'no_blocking_drift']`

- [ ] **Step 2: Run test to verify it fails** — Expected: FAIL, module missing.

- [ ] **Step 3: Implement** `gates.ts` per the exact semantics above (a small helper `overridden(ctx, gate)` shared by the two override-capable gates).

- [ ] **Step 4: Run test to verify it passes** — Run: `pnpm test tests/orchestration/gates.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit** — `feat(orchestration): seven gate implementations with override support and target mapping`.

---

### Task 5: `Pipeline` facade — guarded advance, audit log, status report

**Files:**
- Create: `packages/orchestration/src/pipeline.ts`
- Modify: `packages/orchestration/src/index.ts` (re-export `./pipeline`)
- Test: `tests/orchestration/pipeline.test.ts`

**Interfaces:**
- Consumes: `canAdvance, legalNext` (Task 3); `GATE_BY_TARGET, evaluateGates, GateOutcome` (Task 4); all core types.
- Produces:
  - `interface StatusReport { state: PipelineState; legalNext: PipelineState[]; blocked: { to: PipelineState; gates: { id: GateId; reason?: string }[] }[] }`
  - `class Pipeline`:
    - `constructor(ctx: Partial<PipelineContext> & { state?: PipelineState } = {})` — defaults fill a fresh `PipelineContext` (`designApproved: false, specIds: [], tasks: [], overrides: []`), state defaults `IDLE`; also `static load(path: string): Pipeline` reading JSON `{ state, ctx }` (throws if missing/invalid)
    - `get state(): PipelineState`; `get context(): PipelineContext` (returns the live object)
    - `advance(to: PipelineState): TransitionResult` — order: (1) `canAdvance` check → `{ ok: false, code: 'ILLEGAL_TRANSITION', ... }`, no mutation; (2) evaluate `GATE_BY_TARGET[to] ?? []` → if any fail: `{ ok: false, code: 'GATE_BLOCKED', message: 'gate(s) X, Y blocked <to>', current: from }`, **no state mutation, no audit write**; (3) on success: mutate state, append audit events (`type: 'advance'` for success; `{ gate, reason }` detail for overrides already recorded by the caller), return `{ ok: true, from, to }`
    - `recordAudit(event: AuditEvent): void` — appends to in-memory log
    - `auditLog(): AuditEvent[]`
    - `save(path: string): void` — writes `{ state, ctx }` as pretty JSON (functions in ctx, e.g. `specExists`, are dropped by JSON — document this)
    - `status(): StatusReport` — for every `to` in `legalNext(state)`: if target has gates, evaluate them; entries whose gates all pass are NOT in `blocked`; entries with failures ARE `{ to, gates: failed outcomes }`. So `status()` answers "which next states are reachable and what blocks the rest" (Review Focus #5).

- [ ] **Step 1: Write the failing test** `tests/orchestration/pipeline.test.ts`

- `advances through the happy path`: start IDLE, set `designApproved`, `specIds`, valid `tasks`, `testsPassed`, `reviewDone`, `citationsPassed`, `driftPassed`; advance IDLE→…→DONE one step at a time (SPEC_BINDING target requires has_approved_design — set ctx before each advance); assert final `state === 'DONE'` and `auditLog().filter(e => e.type === 'advance').length === 10`
- `refuses illegal transition: state unchanged` — `advance('PLANNING')` from IDLE ⇒ `ok: false, code: 'ILLEGAL_TRANSITION', current: 'IDLE'`; `state` still `'IDLE'`; no audit entries
- `refuses transition when gate fails: state and audit unchanged` (Review Focus #1) — from SPEC_BINDING with `designApproved: false`, `advance('PLANNING')` ⇒ `ok: false, code: 'GATE_BLOCKED'`; state still `'SPEC_BINDING'`; `auditLog()` empty
- `DONE blocked without override; override recorded in audit` (Review Focus #4) — reach FINISHING with `reviewDone: true` but `citationsPassed` undefined: `advance('DONE')` ⇒ GATE_BLOCKED naming `citations_ok`; then push override record into `context.overrides`, `advance('DONE')` succeeds; `recordAudit` was called by advance — assert audit contains the success entry
- `status() lists blockers after refused transition` (Review Focus #5) — IDLE with nothing set: `status().legalNext` includes `CLARIFYING`; set state SPEC_BINDING via direct advances with gates satisfied, then reset `designApproved: false`… simpler: construct `new Pipeline({ state: 'SPEC_BINDING', designApproved: false })` — wait, that violates the machine only via advance; direct construction of SPEC_BINDING is allowed (tests of status). Assert `status().blocked` has entry `{ to: 'PLANNING', gates: [{ id: 'has_approved_design', ... }] }`
- `save/load round trip` — advance to CLARIFYING, `save(tmpPath)`, `Pipeline.load(tmpPath).state === 'CLARIFYING'` (use `node:fs` + `os.tmpdir()`)

- [ ] **Step 2: Run test to verify it fails** — Expected: FAIL, module missing.

- [ ] **Step 3: Implement** `pipeline.ts` per the exact semantics above.

- [ ] **Step 4: Run all tests** — `pnpm test` — Expected: PASS (all files).

- [ ] **Step 5: Commit** — `feat(orchestration): Pipeline facade with guarded advance, audit log, status report, session persistence`.

---

### Task 6: Status CLI + `sw-pipeline-status` skill

**Files:**
- Create: `packages/orchestration/src/cli.ts`
- Create: `packages/orchestration/package.json` edit — add `"bin": { "sw-status": "./src/cli.ts" }`
- Create: `packages/skills/sw-pipeline-status/SKILL.md`
- Modify: `README.md` (mark Phase 0/1 checkboxes per `docs/specs/09-ACCEPTANCE-CRITERIA.md`)
- Test: `tests/orchestration/cli.test.ts`

**Interfaces:**
- Consumes: `Pipeline` (Task 5).
- Produces: CLI command `npx tsx packages/orchestration/src/cli.ts status` that loads `.superwagui/session.json` (or reports "no session; state IDLE") and prints `JSON.stringify(status(), null, 2)`; SKILL.md documenting the skill contract.

- [ ] **Step 1: Write the failing test** `tests/orchestration/cli.test.ts`

Run via `node:child_process.execFileSync('npx', ['tsx', <cli path>, 'status'], { cwd: tempDir })`:
- with no `.superwagui/session.json`: stdout parses as JSON with `state === 'IDLE'`
- after writing a saved session (use `Pipeline.save`): parsed `state` matches; and `status()` of a SPEC_BINDING ctx shows the `has_approved_design` blocker in stdout

- [ ] **Step 2: Run test to verify it fails** — Expected: FAIL (cli.ts missing).

- [ ] **Step 3: Implement `cli.ts`** — minimal arg parsing (`status` is the only subcommand in Phase 1; unknown args exit code 2 with a message on stderr).

- [ ] **Step 4: Write `SKILL.md`** — frontmatter `name: sw-pipeline-status`, description per `docs/specs/04-SKILLS-AND-TRIGGERS.md`; body: when to trigger (user asks pipeline state / agent is unsure why blocked), inputs (working cwd containing `.superwagui/session.json`), outputs (state, legalNext, blocked reasons), failure behavior (no session file ⇒ IDLE), hand-off (next stage per `docs/specs/03-CORE-WORKFLOW.md`). Note: persistence/session lifecycle beyond status is Phase 4.

- [ ] **Step 5: Run all tests + typecheck** — `pnpm test && pnpm typecheck` — Expected: PASS.

- [ ] **Step 6: Update README progress** — check the Phase 0 and Phase 1 boxes that are now satisfied; leave unchecked anything genuinely open.

- [ ] **Step 7: Commit** — `feat(orchestration): sw-status CLI and sw-pipeline-status skill`.

---

## Out of scope for this plan (explicit)

- Store integration, `spec_ids` existence against a real store, design→spec mining: Phase 2.
- Real verification backends for `tests_pass`/`citations_ok`/`no_blocking_drift` (Phase 1 accepts injected results; mock-first per `docs/specs/08`).
- SessionStart bootstrap / pi extension registration: Phase 4.