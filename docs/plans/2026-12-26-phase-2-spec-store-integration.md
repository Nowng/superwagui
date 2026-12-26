# Phase 2: Spec Store Integration (MCP runtime, approach C) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let superwagui use the wagui Spec Store (via the MCP runtime) during the SPEC_BINDING / PLANNING phases, providing the `sw-bind-design-to-specs` and `sw-plan-with-specs` skills, and demonstrating design → specs → plan with automated tests + a repeatable script.

**Architecture:** Approach C (decided by the user): superwagui **does not import the wagui library and adds no runtime dependency**. Spec store operations happen at the agent layer (the skill instructs the agent to call the `wg_*` MCP tools); orchestration only holds `spec_ids: string[]` and provides a **pure logic validation layer** (spec draft validation, plan binding validation) as hard-track checkpoints. wagui MCP server path: `/mnt/md0/raid0_home/sensei/works/wagui/packages/mcp/dist/index.js` (already built; `~/.pi/agent/mcp.json` points to the same path).

**Tech Stack:** TypeScript (strict, ESM), vitest, tsx, Node stdio JSON-RPC (demo script only).

**Spec:** `docs/specs/05-SPEC-STORE-INTEGRATION.md` (especially the §5.8.0 implementation notes), `docs/specs/04-SKILLS-AND-TRIGGERS.md` §4.5–4.6, `docs/specs/09-ACCEPTANCE-CRITERIA.md`.

## Global Constraints

- Do not modify the wagui core state machine or the confirmed gate (iron rule); this plan does not touch `repo/` at all.
- superwagui adds no new runtime dependencies; dev dependencies reuse the existing vitest/tsx/typescript.
- Spec id format follows wagui: `/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/` (repo/wagui/packages/core/src/models/spec.ts).
- Forward path: at SPEC_BINDING time, specs can only enter the store as `generated` or `under_review`; `confirmed` can only be transitioned on the wagui side after citations are filled in during implementation.
- Existing tests must not be broken: `pnpm test` (vitest run) and `pnpm typecheck` must pass throughout.
- Commit at the end of every task; commit messages use English imperative sentences.
- Documentation and SKILL.md content in Traditional Chinese (consistent with the existing docs/specs); code identifiers in English.

## Review Focus

(Failure modes implied by the spec but without obvious tests, each pinned to its owning task)

1. **Invalid spec id format** (uppercase, leading digit, whitespace) → `normalizeSpecDraft` must reject it and give a clear error containing the id (Task 1).
2. **Claiming `status: "confirmed"` at the bind stage** → must be rejected (forward path rule, 5.8.0.3) (Task 1).
3. **Duplicate spec ids** (two drafts with the same id in the same batch) → clear error, do not silently overwrite (Task 1).
4. **A task in the plan whose `spec_ids` is empty or references an unknown id** → gate failure message includes the task_id / spec id (Task 1 keeps the existing message format when refactoring the gate).
5. **MCP demo: open the store on an empty directory → upsert → query** must make a real round trip and verify the result count (Task 4).

---

### Task 1: spec-binding pure logic module + gate wiring

**Files:**
- Create: `packages/orchestration/src/spec-binding.ts`
- Create: `packages/orchestration/test/spec-binding.test.ts`
- Modify: `packages/orchestration/src/gates.ts` (change `plan_has_spec_ids` to use `validatePlanBinding`)
- Modify: `packages/orchestration/src/index.ts` (export `./spec-binding.js`)
- Test: `packages/orchestration/test/spec-binding.test.ts`, existing `packages/orchestration/test/gates.test.ts` (must not be broken)

**Interfaces:**
- Consumes: `TaskBinding`, `GateOutcome` (`packages/core/src/types.ts`, already exists).
- Produces (later tasks depend on these):
  - `SPEC_ID_PATTERN: RegExp`
  - `BIND_STATUSES = ['generated','under_review'] as const`; `type BindStatus`
  - `interface SpecDraft { id: string; title: string; type?: string; nature?: string; origin?: string; confidence?: number; status?: BindStatus; ears?: string | null; body?: string }`
  - `interface NormalizedSpec { node: Record<string, unknown>; body?: string; note: string }` (node can be passed directly as the `node` argument of `wg_spec_upsert`)
  - `normalizeSpecDraft(draft: unknown): { ok: true; value: NormalizedSpec } | { ok: false; errors: string[] }`
  - `validateSpecDrafts(drafts: unknown): { ok: true; specs: NormalizedSpec[] } | { ok: false; errors: string[] }` (including cross-draft duplicate id detection)
  - `validatePlanBinding(tasks: TaskBinding[], knownSpecIds?: string[]): { ok: boolean; errors: string[] }`

- [x] **Step 1: Write failing tests** `packages/orchestration/test/spec-binding.test.ts`

Test cases (one `it` each):
1. Valid minimal draft (only id + title) → ok; `value.node` contains the defaults: `type:'requirement'`, `nature:'technical'`, `origin:'explicit'`, `confidence:0.5`, `status:'generated'`, `sources:[]`, `edges:[]`, `review:[]`; `value.note` contains `bound from design`.
2. id `'Auth.Login'` → errors contain `invalid spec id` and the original id.
3. `status:'confirmed'` → errors contain `not allowed at bind time`.
4. `confidence: 1.5` → errors contain `confidence`.
5. `type:'banana'` → errors contain `type`.
6. `validateSpecDrafts` with two drafts of the same id → errors contain `duplicate spec id` and that id.
7. `validateSpecDrafts('not-an-array')` → ok:false.
8. `validatePlanBinding`: empty tasks → `['plan has no tasks']`; task with `spec_ids: []` → contains `has no spec ids`; knownSpecIds missing some id → contains `references unknown spec`; all valid → ok:true.
9. Existing gate test message format is preserved: the `plan_has_spec_ids` gate returns `passed:false` with a reason containing `'plan has no tasks'` for an empty plan (run the existing gates.test.ts to confirm).

- [x] **Step 2: Run the tests and confirm failure** — Run: `pnpm vitest run packages/orchestration/test/spec-binding.test.ts` — Expected: FAIL (module does not exist).

- [x] **Step 3: Implement `spec-binding.ts`**
  - Enum value constants: types `['requirement','design-decision','impl-note','test-case','constraint']`, natures `['business','presentation','technical']`, origins `['explicit','inferred']` (consistent with repo/wagui/packages/core/src/models/spec.ts).
  - `normalizeSpecDraft`: first do a shape check (object, id/title are non-empty strings), then validate field by field; error message format `` `spec draft <id>: <problem>` `` (use index/`<unknown>` when the id cannot be read). The returned `node` fills in the default fields (see test case 1); `body` is included only when it has a value; `note` is a fixed string containing `bound from design`.
  - `validateSpecDrafts`: array check → normalize one by one → duplicate id check (use a Set, error `` `duplicate spec id: <id>` ``).
  - `validatePlanBinding(tasks, knownSpecIds?)`: empty array → `['plan has no tasks']`; each task with `spec_ids.length===0` → `` `task <task_id> has no spec ids` ``; unknown id when knownSpecIds is given → `` `task <task_id> references unknown spec <specId>` ``. **The strings must match the existing messages in gates.ts exactly** (gates.test.ts may assert on them).
- [x] **Step 4: Refactor `plan_has_spec_ids` in `gates.ts`** to call `validatePlanBinding(ctx.tasks, ctx.specIds.length ? ctx.specIds : undefined)` — note: the existing gate uses the `ctx.specExists` callback; if keeping the semantics of preferring `specExists` and falling back to `ctx.specIds` as knownSpecIds conflicts with the existing tests, the rule is **do not break the existing gates.test.ts** (read that test first before deciding the wiring). On failure, `reason` uses the first error.
- [x] **Step 5: Add `export * from './spec-binding.js';` to `index.ts`**, then run `pnpm typecheck`.
- [x] **Step 6: All tests pass** — Run: `pnpm test && pnpm typecheck` — Expected: all PASS.
- [x] **Step 7: Commit** — `git add packages/orchestration && git commit -m "add spec-binding validation layer and wire plan gate"`

---

### Task 2: CLI validation subcommands (hard-track checkpoints)

**Files:**
- Modify: `packages/orchestration/src/cli.ts`
- Test: `packages/orchestration/test/cli.test.ts` (Create if it does not exist; test by spawning tsx or importing the main function directly — read the existing structure of cli.ts first to decide, keeping the style consistent with the existing `status` subcommand)

**Interfaces:**
- Consumes: Task 1's `validateSpecDrafts`, `validatePlanBinding`.
- Produces: CLI subcommands `validate-specs <file.json>` and `validate-plan <file.json>`; exit code 0=ok, 1=validation failure (errors printed line by line to stdout), 2=usage/file error.

- [x] **Step 1: Write failing tests**: `validate-specs` exits 0 for a valid fixture (a JSON array containing one valid draft); exits 1 for a fixture with a bad id and stdout contains `invalid spec id`; exits 2 when the file does not exist. `validate-plan` exits 0 for a valid plan (all tasks have spec_ids); exits 1 for a task with empty spec_ids and the output contains `has no spec ids`.
- [x] **Step 2: Run the tests and confirm failure**.
- [x] **Step 3: Implement**: add two branches to the subcommand dispatch in cli.ts; JSON reading uses `node:fs`, parse failure → exit 2 and print `invalid JSON: <file>`. The error list is printed line by line.
- [x] **Step 4: Tests pass** — Run: `pnpm test` — Expected: PASS.
- [x] **Step 5: Commit** — `git commit -am "add validate-specs and validate-plan CLI subcommands"`

---

### Task 3: Two skills (sw-bind-design-to-specs, sw-plan-with-specs)

**Files:**
- Create: `packages/skills/sw-bind-design-to-specs/SKILL.md`
- Create: `packages/skills/sw-plan-with-specs/SKILL.md`
- Modify: `packages/skills/README.md` (add two entries to the list)

**Interfaces:**
- Consumes: Task 1/2's CLI and validation functions (used by the skills to instruct the agent); `wg_*` MCP tools (agent runtime).
- Produces: no program interface; the skill contract conforms to docs/specs/04 §4.5.

**SKILL.md format**: follow the frontmatter (name, description) + section structure (When to trigger / Inputs / How to run / Outputs / Failure behavior) of `packages/skills/sw-pipeline-status/SKILL.md`. The content points are as follows (the implementer writes out the full Chinese content accordingly):

- [x] **Step 1: Write `sw-bind-design-to-specs/SKILL.md`**
  - frontmatter description: create spec nodes from an approved Design document and produce spec_ids[].
  - When to trigger: the pipeline enters SPEC_BINDING; or the user asks to bind the design into the spec store.
  - Inputs: approved Design (content or path); Spec Store root (optional, default `<project>/.superwagui/specs`).
  - How to run (hard-track + soft-track dual-track writing, 5.8.0.4):
    1. Read the Design; map each major behavior/component to at least one spec draft (mapping suggestions in 05 §5.6), ids use dot-separated stable naming.
    2. Write the drafts as a JSON array file and run `npx tsx packages/orchestration/src/cli.ts validate-specs <drafts.json>`; **failures must be fixed first, do not continue**.
    3. After it passes, call MCP: `wg_store_open` (root) → `wg_spec_upsert` for each draft (node uses NormalizedSpec.node; status can only be `generated`/`under_review`) → `wg_spec_link` to link related specs when necessary.
    4. `wg_spec_query` to confirm all ids exist.
  - Outputs: `spec_ids: string[]` + a one-line summary for each spec (id, title, status) + the store root path.
  - Failure behavior: validation failure → list the errors and fix suggestions; MCP failure (store not open, upsert rejected) → report the error message as is, do not silently skip.
- [x] **Step 2: Write `sw-plan-with-specs/SKILL.md`**
  - frontmatter description: a planning skill based on writing-plans that forces every task to bind spec_ids.
  - When to trigger: the pipeline enters PLANNING; after SPEC_BINDING has produced spec_ids[].
  - Inputs: Design + `spec_ids[]` (from sw-bind-design-to-specs).
  - How to run: use superpowers:writing-plans to produce the plan; every task must contain `task_id/title/files/spec_ids/verification` (TaskBinding shape, 05 §5.2); spec_ids can only reference ids produced at the bind stage (may reference specs not yet confirmed, 5.8.0.3); after producing, run `npx tsx packages/orchestration/src/cli.ts validate-plan <plan.json>`, and on failure fix and re-run.
  - Outputs: plan (tasks array, each task containing spec_ids) + the validate-plan validation report (pass/fail + messages).
  - Failure behavior: missing spec_ids or referencing an unknown id → validate-plan exits 1, fix item by item; do not produce tasks without spec_ids.
- [x] **Step 3: Update the list in `packages/skills/README.md`**.
- [x] **Step 4: Verify** — the frontmatter of both SKILL.md files can be parsed by yaml (a simple `node -e` check or visual comparison with the existing format); `pnpm test` still passes everything.
- [x] **Step 5: Commit** — `git add packages/skills && git commit -m "add sw-bind-design-to-specs and sw-plan-with-specs skills"`

---

### Task 4: Repeatable MCP demo script + README progress update

**Files:**
- Create: `scripts/phase2-demo.mjs`
- Modify: `README.md` (root directory; add a "Current progress" section: Phase 0/1 complete, Phase 2 completed items)

**Interfaces:**
- Consumes: wagui MCP server (stdio JSON-RPC; path first read from env `SUPERWAGUI_WAGUI_MCP`, default `/mnt/md0/raid0_home/sensei/works/wagui/packages/mcp/dist/index.js`); Task 1's valid draft shape.
- Produces: `node scripts/phase2-demo.mjs [store-root]` (default mkdtemp); exit 0=demo all passed, 1=any round failed.

- [x] **Step 1: Write the script** (Node ESM, no dependencies):
  - `spawn('node', [serverPath])`, stdio pipe; use readline to parse JSON-RPC responses line by line, matching requests by `id`.
  - Handshake: send `initialize` (protocolVersion `'2024-11-05'`, capabilities `{}`, clientInfo `{name:'superwagui-demo',version:'0.1.0'}`) → wait for the response → send `notifications/initialized`.
  - Rounds (assert each round; on failure print a message and exit 1):
    1. `tools/call wg_store_open {root, create:true}` → result `ok:true`.
    2. `tools/call wg_spec_upsert {node:{id:'demo.auth.login',title:'Login success creates session',type:'requirement',status:'generated',nature:'technical',origin:'explicit',confidence:0.5,sources:[],edges:[],review:[]}, note:'phase2 demo'}` → `created:true`; the second spec `demo.auth.lockout` likewise.
    3. `tools/call wg_spec_query {status:['generated']}` → array length ≥2 and contains both ids.
    4. (Negative case) `wg_spec_upsert` a node with `status:'confirmed'` or a bad id → must return an error (MCP isError or throw), printing "hard track confirms: the store rejected an illegal node". If the server side accepts the bad id (no error), change to asserting that after `wg_spec_get` the query cannot find it, and note the difference in a script comment — **go by the actual behavior of the source code**.
  - At the end print `PHASE2 DEMO PASS`. If the server file does not exist → exit 1 and print a clear message (including the env var name hint).
- [x] **Step 2: Run it manually once** — Run: `node scripts/phase2-demo.mjs` — Expected: `PHASE2 DEMO PASS`, exit 0. (The assertion of the negative-case round is adjusted to the actual server behavior; see Step 1.4.)
- [x] **Step 3: Update the root `README.md`**: "Current progress" lists the Phase 0–2 completion status and the deliverables of this phase (spec-binding validation layer, CLI subcommands, two skills, demo script).
- [x] **Step 4: Final verification** — Run: `pnpm test && pnpm typecheck && node scripts/phase2-demo.mjs` — Expected: all PASS.
- [x] **Step 5: Commit** — `git add scripts README.md && git commit -m "add phase2 MCP demo script and update progress in README"`

---

## Acceptance check (docs/specs/09 Phase 2)

| Acceptance item | Coverage |
|---|---|
| Can open/use the Spec Store (integrating wagui capability) | Task 4 demo makes a real MCP round trip; Task 3 skill instructs the agent to operate |
| sw-bind-design-to-specs produces non-empty spec_ids[], clear errors on failure | Task 1 (validation layer) + Task 3 (skill contract) + Task 4 (demo) |
| sw-plan-with-specs: every task contains spec_ids, missing spec_ids fails validation | Task 1 `validatePlanBinding` + Task 2 CLI + Task 3 skill |
| The state machine uses the above capabilities at SPEC_BINDING/PLANNING | Task 1 Step 4 (gate wiring) |
| At least one automated test or repeatable script demonstrates design→specs→plan | Task 1/2 vitest + Task 4 demo script |
| Tests pass | The final `pnpm test` of each task's Step |
