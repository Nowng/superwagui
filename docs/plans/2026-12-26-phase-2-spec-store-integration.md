# Phase 2: Spec Store Integration（MCP runtime，approach C）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 讓 superwagui 在 SPEC_BINDING / PLANNING 階段能使用 wagui Spec Store（经 MCP runtime），提供 `sw-bind-design-to-specs` 與 `sw-plan-with-specs` 兩個 skill，並用自動化測試＋可重複腳本示範 design → specs → plan。

**Architecture:** Approach C（用戶已決定）：superwagui **不 import wagui library、不加任何 runtime dependency**。Spec store 操作發生在 agent 層（skill 指示 agent 呼叫 `wg_*` MCP tools）；orchestration 只持有 `spec_ids: string[]`，並提供**純邏輯驗證層**（spec draft 驗證、plan binding 驗證）作為硬軌檢查點。wagui MCP server 路徑：`/mnt/md0/raid0_home/sensei/works/wagui/packages/mcp/dist/index.js`（已 build；`~/.pi/agent/mcp.json` 指向同一路徑）。

**Tech Stack:** TypeScript (strict, ESM)、vitest、tsx、Node stdio JSON-RPC（僅 demo 腳本）。

**Spec:** `docs/specs/05-SPEC-STORE-INTEGRATION.md`（特別是 §5.8.0 實作註記）、`docs/specs/04-SKILLS-AND-TRIGGERS.md` §4.5–4.6、`docs/specs/09-ACCEPTANCE-CRITERIA.md`。

## Global Constraints

- 不修改 wagui core 的 state machine 與 confirmed gate（iron rule）；本 plan 完全不動 `repo/`。
- superwagui 不新增 runtime dependency；dev 依賴沿用現有的 vitest/tsx/typescript。
- Spec id 格式沿用 wagui：`/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/`（repo/wagui/packages/core/src/models/spec.ts）。
- Forward path：SPEC_BINDING 時 spec 只能以 `generated` 或 `under_review` 進 store；`confirmed` 只能在實作補 citation 後由 wagui 端 transition。
- 現有測試不可破壞：`pnpm test`（vitest run）與 `pnpm typecheck` 全程必須通過。
- 每個 task 結束都要 commit；commit message 用英文祈使句。
- 文件與 SKILL.md 內容用繁體中文（與现有 docs/specs 一致），程式碼 identifiers 用英文。

## Review Focus

（spec 暗示但沒有明顯測試的失敗模式，各自钉進 owning task）

1. **無效 spec id 格式**（大寫、開頭數字、空白）→ `normalizeSpecDraft` 必須拒绝並給出含 id 的明確錯誤（Task 1）。
2. **bind 階段宣稱 `status: "confirmed"`** → 必須拒绝（forward path 規則，5.8.0.3）（Task 1）。
3. **重複的 spec id**（同批次兩個 draft 同 id）→ 明確錯誤，不 silently 覆蓋（Task 1）。
4. **plan 中某個 task 的 `spec_ids` 為空或引用未知 id** → gate 失敗訊息含 task_id / spec id（Task 1 重構 gate 時保持既有訊息格式）。
5. **MCP demo：store 为空目錄開啟 → upsert → query** 必须真實往返並驗證結果數量（Task 4）。

---

### Task 1: spec-binding 純邏輯模組 + gate 接線

**Files:**
- Create: `packages/orchestration/src/spec-binding.ts`
- Create: `packages/orchestration/test/spec-binding.test.ts`
- Modify: `packages/orchestration/src/gates.ts`（`plan_has_spec_ids` 改用 `validatePlanBinding`）
- Modify: `packages/orchestration/src/index.ts`（export `./spec-binding.js`）
- Test: `packages/orchestration/test/spec-binding.test.ts`、既有 `packages/orchestration/test/gates.test.ts`（不可破壞）

**Interfaces:**
- Consumes: `TaskBinding`、`GateOutcome`（`packages/core/src/types.ts`，已存在）。
- Produces（後續 task 依赖）:
  - `SPEC_ID_PATTERN: RegExp`
  - `BIND_STATUSES = ['generated','under_review'] as const`；`type BindStatus`
  - `interface SpecDraft { id: string; title: string; type?: string; nature?: string; origin?: string; confidence?: number; status?: BindStatus; ears?: string | null; body?: string }`
  - `interface NormalizedSpec { node: Record<string, unknown>; body?: string; note: string }`（node 可直接作為 `wg_spec_upsert` 的 `node` 參數）
  - `normalizeSpecDraft(draft: unknown): { ok: true; value: NormalizedSpec } | { ok: false; errors: string[] }`
  - `validateSpecDrafts(drafts: unknown): { ok: true; specs: NormalizedSpec[] } | { ok: false; errors: string[] }`（含跨 draft 重複 id 偵測）
  - `validatePlanBinding(tasks: TaskBinding[], knownSpecIds?: string[]): { ok: boolean; errors: string[] }`

- [ ] **Step 1: 寫失敗測試** `packages/orchestration/test/spec-binding.test.ts`

Test cases（每個一個 `it`）：
1. 合法最小 draft（只有 id + title）→ ok；`value.node` 含預設：`type:'requirement'`、`nature:'technical'`、`origin:'explicit'`、`confidence:0.5`、`status:'generated'`、`sources:[]`、`edges:[]`、`review:[]`；`value.note` 含 `bound from design`。
2. id `'Auth.Login'` → errors 含 `invalid spec id` 且含原 id。
3. `status:'confirmed'` → errors 含 `not allowed at bind time`。
4. `confidence: 1.5` → errors 含 `confidence`。
5. `type:'banana'` → errors 含 `type`。
6. `validateSpecDrafts` 兩個同 id draft → errors 含 `duplicate spec id` 與該 id。
7. `validateSpecDrafts('not-an-array')` → ok:false。
8. `validatePlanBinding`：空 tasks → `['plan has no tasks']`；task `spec_ids: []` → 含 `has no spec ids`；knownSpecIds 不含某 id → 含 `references unknown spec`；全部合法 → ok:true。
9. 既有 gate 測試訊息格式保持：`plan_has_spec_ids` gate 對空 plan 回 `passed:false, reason 含 'plan has no tasks'`（跑既有 gates.test.ts 確認）。

- [ ] **Step 2: 跑測試確認失敗** — Run: `pnpm vitest run packages/orchestration/test/spec-binding.test.ts` — Expected: FAIL（module 不存在）。

- [ ] **Step 3: 實作 `spec-binding.ts`**
  - 枚舉值常量：types `['requirement','design-decision','impl-note','test-case','constraint']`、natures `['business','presentation','technical']`、origins `['explicit','inferred']`（與 repo/wagui/packages/core/src/models/spec.ts 一致）。
  - `normalizeSpecDraft`：先做 shape check（object、id/title 為非空字串），再逐欄位驗證；錯誤訊息格式 `` `spec draft <id>: <問題>` ``（id 無法讀時用 index/`<unknown>`）。回傳的 `node` 補齊預設欄位（見 test case 1）；`body` 僅在有值時帶入；`note` 固定字串含 `bound from design`。
  - `validateSpecDrafts`：array check → 逐個 normalize → 重複 id 檢查（用 Set，錯誤 `` `duplicate spec id: <id>` ``）。
  - `validatePlanBinding(tasks, knownSpecIds?)`：空 array → `['plan has no tasks']`；每 task `spec_ids.length===0` → `` `task <task_id> has no spec ids` ``；有 knownSpecIds 時未知 id → `` `task <task_id> references unknown spec <specId>` ``。**字串必須與 gates.ts 現有訊息完全一致**（gates.test.ts 可能断言）。
- [ ] **Step 4: 重構 `gates.ts` 的 `plan_has_spec_ids`** 改為呼叫 `validatePlanBinding(ctx.tasks, ctx.specIds.length ? ctx.specIds : undefined)`——注意：現有 gate 用 `ctx.specExists` 回呼；保留 `specExists` 優先、無 then 用 `ctx.specIds` 作為 knownSpecIds 的語意若與現有測試衝突，以**不破壞現有 gates.test.ts** 為準（先讀該測試再決定接線方式）。失敗時 `reason` 用第一條 error。
- [ ] **Step 5: `index.ts` 加 `export * from './spec-binding.js';`**，跑 `pnpm typecheck`。
- [ ] **Step 6: 全部測試通過** — Run: `pnpm test && pnpm typecheck` — Expected: 全 PASS。
- [ ] **Step 7: Commit** — `git add packages/orchestration && git commit -m "add spec-binding validation layer and wire plan gate"`

---

### Task 2: CLI 驗證子命令（硬軌檢查點）

**Files:**
- Modify: `packages/orchestration/src/cli.ts`
- Test: `packages/orchestration/test/cli.test.ts`（若無則 Create；用 spawn tsx 或直接 import main 函數測試——先讀 cli.ts 现有結構決定，保持與現有 `status` 子命令一致的風格）

**Interfaces:**
- Consumes: Task 1 的 `validateSpecDrafts`、`validatePlanBinding`。
- Produces: CLI 子命令 `validate-specs <file.json>` 與 `validate-plan <file.json>`；exit code 0=ok、1=驗證失敗（errors 逐行印到 stdout）、2=usage/檔案錯誤。

- [ ] **Step 1: 寫失敗測試**：`validate-specs` 對合法 fixture（含一個合法 draft 的 JSON array）exit 0；對含坏 id 的 fixture exit 1 且 stdout 含 `invalid spec id`；檔案不存在 exit 2。`validate-plan` 對合法 plan（tasks 都有 spec_ids）exit 0；對空 spec_ids 的 task exit 1 且含 `has no spec ids`。
- [ ] **Step 2: 跑測試確認失敗**。
- [ ] **Step 3: 實作**：在 cli.ts 的 subcommand dispatch 加兩個分支；JSON 讀取用 `node:fs`，parse 失敗 → exit 2 並印 `invalid JSON: <file>`。錯誤列表逐行印出。
- [ ] **Step 4: 測試通過** — Run: `pnpm test` — Expected: PASS。
- [ ] **Step 5: Commit** — `git commit -am "add validate-specs and validate-plan CLI subcommands"`

---

### Task 3: 兩個 skill（sw-bind-design-to-specs、sw-plan-with-specs）

**Files:**
- Create: `packages/skills/sw-bind-design-to-specs/SKILL.md`
- Create: `packages/skills/sw-plan-with-specs/SKILL.md`
- Modify: `packages/skills/README.md`（列表加兩項）

**Interfaces:**
- Consumes: Task 1/2 的 CLI 與驗證函數（skill 指示 agent 使用）；`wg_*` MCP tools（agent runtime）。
- Produces: 無程式介面；skill 契約符合 docs/specs/04 §4.5。

**SKILL.md 格式**：沿用 `packages/skills/sw-pipeline-status/SKILL.md` 的 frontmatter（name、description）＋段落結構（When to trigger / Inputs / How to run / Outputs / Failure behavior）。內容要點如下（實作者按此寫出完整中文內容）：

- [ ] **Step 1: 寫 `sw-bind-design-to-specs/SKILL.md`**
  - frontmatter description：從已核准的 Design 文件建立 spec 節點並產出 spec_ids[]。
  - When to trigger：pipeline 進入 SPEC_BINDING；或用戶要求把 design 綁進 spec store。
  - Inputs：已核准 Design（內容或路徑）；Spec Store root（可選，預設 `<project>/.superwagui/specs`）。
  - How to run（硬軌＋軟軌雙軌寫法，5.8.0.4）：
    1. 讀 Design，每個主要行為/組件對應至少一個 spec draft（05 §5.6 映射建議），id 用點分隔穩定命名。
    2. 把 drafts 寫成 JSON array 檔，跑 `npx tsx packages/orchestration/src/cli.ts validate-specs <drafts.json>`；**失敗必須先修復，不得繼續**。
    3. 通過後呼叫 MCP：`wg_store_open`（root）→ 對每个 draft `wg_spec_upsert`（node 用NormalizedSpec.node；status 只能 `generated`/`under_review`）→ 必要時 `wg_spec_link` 連結相關 specs。
    4. `wg_spec_query` 確認所有 id 存在。
  - Outputs：`spec_ids: string[]` ＋每個 spec 的一行摘要（id、title、status）＋store root 路徑。
  - Failure behavior：驗證失敗→列出錯誤與修復建議；MCP 失敗（store 未開、upsert 被拒）→原樣回報錯誤訊息，不得静默跳過。
- [ ] **Step 2: 寫 `sw-plan-with-specs/SKILL.md`**
  - frontmatter description：以 writing-plans 為底、強制每個 task 綁定 spec_ids 的 planning skill。
  - When to trigger：pipeline 進入 PLANNING；SPEC_BINDING 产出 spec_ids[] 之後。
  - Inputs：Design ＋ `spec_ids[]`（来自 sw-bind-design-to-specs）。
  - How to run：使用 superpowers:writing-plans 產出 plan；每個 task 必須含 `task_id/title/files/spec_ids/verification`（TaskBinding 形状，05 §5.2）；spec_ids 只能引用 bind 階段产出的 ids（可引用尚未 confirmed 的 spec，5.8.0.3）；產出後跑 `npx tsx packages/orchestration/src/cli.ts validate-plan <plan.json>`，失敗必须修復後重跑。
  - Outputs：plan（tasks 陣列，每 task 含 spec_ids）＋ validate-plan 驗證報告（pass/fail ＋訊息）。
  - Failure behavior：缺 spec_ids 或引用未知 id → validate-plan exit 1，逐條修正；不得产生無 spec_ids 的 task。
- [ ] **Step 3: 更新 `packages/skills/README.md`** 列表。
- [ ] **Step 4: 驗證** — 兩個 SKILL.md frontmatter 可被 yaml parse（`node -e` 简单檢查或肉眼比對现有格式）；`pnpm test` 仍全過。
- [ ] **Step 5: Commit** — `git add packages/skills && git commit -m "add sw-bind-design-to-specs and sw-plan-with-specs skills"`

---

### Task 4: 可重複 MCP demo 腳本＋README 進度更新

**Files:**
- Create: `scripts/phase2-demo.mjs`
- Modify: `README.md`（根目录；加「目前進度」section：Phase 0/1 完成、Phase 2 完成項目）

**Interfaces:**
- Consumes: wagui MCP server（stdio JSON-RPC；路徑先读 env `SUPERWAGUI_WAGUI_MCP`，預設 `/mnt/md0/raid0_home/sensei/works/wagui/packages/mcp/dist/index.js`）；Task 1 的合法 draft 形状。
- Produces: `node scripts/phase2-demo.mjs [store-root]`（預設 mkdtemp）；exit 0=demo 全過、1=任一回合失敗。

- [ ] **Step 1: 寫腳本**（Node ESM，無依賴）：
  - `spawn('node', [serverPath])`，stdio pipe；用 readline 逐行 parse JSON-RPC response，以 `id` 配對 request。
  - 交握：送 `initialize`（protocolVersion `'2024-11-05'`、capabilities `{}`、clientInfo `{name:'superwagui-demo',version:'0.1.0'}`）→ 等 response → 送 `notifications/initialized`。
  - 回合（每回合 assert，失敗印訊息並 exit 1）：
    1. `tools/call wg_store_open {root, create:true}` → 結果 `ok:true`。
    2. `tools/call wg_spec_upsert {node:{id:'demo.auth.login',title:'登入成功建立 session',type:'requirement',status:'generated',nature:'technical',origin:'explicit',confidence:0.5,sources:[],edges:[],review:[]}, note:'phase2 demo'}` → `created:true`；第二個 spec `demo.auth.lockout` 同理。
    3. `tools/call wg_spec_query {status:['generated']}` → 陣列長度 ≥2 且含兩個 id。
    4. （负例）`wg_spec_upsert` 一個 `status:'confirmed'` 的 node 或坏 id → 必須回 error（MCP isError 或 throw），印出「硬軌確認：store 拒绝了非法節點」。若 server 端接受坏 id（不报错），改為断言 `wg_spec_get` 後 query 不到，并在 script 註解記下差異——**以原始碼實際行為為準**。
  - 結束印 `PHASE2 DEMO PASS`。server 檔不存在 → exit 1 印明确訊息（含 env 變名提示）。
- [ ] **Step 2: 手動跑一次** — Run: `node scripts/phase2-demo.mjs` — Expected: `PHASE2 DEMO PASS`，exit 0。（負例回合的斷言依實際 server 行為調整，见 Step 1.4。）
- [ ] **Step 3: 更新根 `README.md`**：「目前進度」列出 Phase 0–2 完成狀態與本 phase 交付物（spec-binding 驗證層、CLI 子命令、兩個 skill、demo 腳本）。
- [ ] **Step 4: 最終驗證** — Run: `pnpm test && pnpm typecheck && node scripts/phase2-demo.mjs` — Expected: 全 PASS。
- [ ] **Step 5: Commit** — `git add scripts README.md && git commit -m "add phase2 MCP demo script and update progress in README"`

---

## 验收対照（docs/specs/09 Phase 2）

| 验收項目 | 覆盖 |
|---|---|
| 能開啟/使用 Spec Store（整合 wagui 能力） | Task 4 demo 真實 MCP 往返；Task 3 skill 指示 agent 操作 |
| sw-bind-design-to-specs 產出非空 spec_ids[]、失敗有明確錯誤 | Task 1（驗證層）＋Task 3（skill 契約）＋Task 4（demo） |
| sw-plan-with-specs 每個 task 含 spec_ids、缺spec_ids驗證失敗 | Task 1 `validatePlanBinding` ＋Task 2 CLI＋Task 3 skill |
| 狀態機在 SPEC_BINDING/PLANNING 使用上述能力 | Task 1 Step 4（gate 接線） |
| 至少一個自動化測試或可重複腳本示範 design→specs→plan | Task 1/2 vitest＋Task 4 demo 腳本 |
| 測試通過 | 每 task Step 的最終 `pnpm test` |