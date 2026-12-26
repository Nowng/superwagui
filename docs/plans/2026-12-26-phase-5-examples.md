# Phase 5 Plan — 端到端範例與流程斷點修正

- **Branch**: `phase-5-examples`
- **Date**: 2026-12-26
- **Source of truth**: `docs/specs/08-IMPLEMENTATION-PHASES.md`（Phase 5 段）、`docs/specs/09-ACCEPTANCE-CRITERIA.md`（Phase 5 驗收）、`docs/superpowers/specs/2026-12-26-superwagui-design.md`（happy path 定義）

## Goal

跑通一條完整的新機能開發快樂路徑（需求 → design → bind specs → plan → TDD 實作 → verify → finish），並把它固化成可重複的範例。走一遍會暴露流程斷點——目前 CLI 無法把「設計已核准」「specs 已綁定」「plan 已產出」「review 已完成」這些決策記錄進 pipeline session，導致 `sw advance` 在 SPEC_BINDING／PLANNING／READY_TO_IMPLEMENT／REVIEWING 四個 gate 上必然 GATE_BLOCKED。本phase 補上 decision-recording 路徑（hard track 的 CLI 半边），再產出 counter-service 範例與 end-to-end demo。

驗收對應（09-ACCEPTANCE-CRITERIA.md Phase 5）：

1. `examples/` 有完整可重現的小專案示範 → Task 4＋5
2. 示範涵蓋需求→design→bind specs→plan（含 spec_ids）→實作→verify→finish → Task 2＋3＋5
3. 依文件操作可走完快樂路徑 → Task 2＋3＋5＋6（RUNLOG 與 skills 文件對齊）
4. 根 README 更新使用方式與進度 → Task 6
5. 已知限制寫清楚 → Task 6

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | 本 plan 文件。 | docs: phase 5 plan |
| 2 | `packages/orchestration/src/pipeline.ts` 新增四個 decision-recording 方法（模式仿 `addOverride`：先 push audit event 再 mutate ctx）：`recordDesignApproval(by)` 設 `ctx.designApproved=true`、audit `{type:'decision', detail:{decision:'design-approved', by}}`；`bindSpecs(ids, by?)` 設 `ctx.specIds=ids`、audit `{type:'decision', detail:{decision:'specs-bound', ids, by}}`；`setPlan(tasks, by?)` 設 `ctx.tasks=tasks`、audit `{type:'decision', detail:{decision:'plan-set', taskCount, by}}`；`recordReviewDone(by)` 設 `ctx.reviewDone=true`、audit `{type:'decision', detail:{decision:'review-done', by}}`。`save/load` 已序列化整個 ctx，無需改。附測試（`tests/orchestration/pipeline.test.ts` 新增 describe）：四方法各自設置 ctx 欄位＋audit 事件內容正確；save→load 往返後 decision 欄位保留。 | feat(orchestration): pipeline decision recording |
| 3 | `packages/orchestration/src/cli.ts` 新增 `sw record <what>` 子命令：`design --approved --by <who>`（--by 必填非空，否則 exit 2）；`specs --ids a,b,c [--store <root>]`（ids 非空驗證；--store 給定時用 SpecStore.open(root).list() 驗證每個 id 存在，不存在列出不存在者並 exit 1）；`plan --file <f.json> [--store <root>]`（讀檔、`validatePlanBinding(tasks, knownSpecIds)` 驗證通過才寫入 ctx.tasks；knownSpecIds 優先用 --store 的 store ids，否則用 ctx.specIds）；`review --done --by <who>`。每個子命令成功後 `pipeline.save(sessionPath)` 並印出決策摘要。無 session 檔時與 status/advance 同路徑建立新 session。附測試（`tests/orchestration/cli.test.ts` 新增 describe）：design/specs/plan/review 四條成功路徑（status/advance 可觀察到對應 gate 通過）；--by 缺失 exit 2；specs id 不存在 exit 1；plan 檔非法 exit 1。 | feat(cli): sw record subcommand |
| 4 | `examples/counter-service/`：可重現小專案素材。`requirements.md`（EARS 四類各至少一條：ubiquitous counter.value、event counter.add、event counter.reset、unwanted counter.negative-guard）；`design.md`（模組 API `createCounter()`、狀態、錯誤策略）；`specs-drafts.json`（4 條 spec drafts，id 合規 `[a-z][a-z0-9-]*(\.[a-z0-9-]+)*`，sources 於 bind 階段為空）；`plan.json`（tasks 含 task_id/title/files/spec_ids/verification，spec_ids 引用 drafts 的 id）；`src/counter.js`（實作：value/add/reset，add 對非負整數以外拋 RangeError）；`test/counter.test.js`（node:test＋assert，對應四條 spec）；`package.json`（`{"type":"module"}`，無依賴）；`README.md`（範例說明＋如何手動走一遍）。 | docs(examples): counter-service example |
| 5 | `scripts/phase5-demo.mjs`：end-to-end 快樂路徑 demo（仿 `scripts/phase4-demo.mjs`，tsx spawn CLI）。流程：開暫態 workspace → copy 範例素材（docs/specs/plan 先入；test 先入並跑 `node --test` 示範 red，src 後入跑 green 示範 TDD）→ `sw advance CLARIFYING/DESIGN_REVIEW` → 示範 gate 斷點（未記錄決策直接 `sw advance SPEC_BINDING` 被拒 exit 1）→ `sw record design/specs/plan/review` 逐步記錄（specs 經 tsx import spec-core src 寫入 store 並 computeDigest 全檔 digest）→ 逐步 `sw advance` 到 READY_TO_IMPLEMENT/IMPLEMENTING → `sw verify --test-cmd "node --test"` → REVIEWING → FINISHING → `sw verify --store` citation＋drift 通過 → `sw advance DONE` → 全部通過印 `PHASE5 DEMO PASS`，任何步驟失敗 exit 非零並印出失敗步驟。 | test(examples): phase 5 end-to-end demo |
| 6 | 文件與驗收：`examples/counter-service/RUNLOG.md`（實際執行 demo 的指令序列＋關鍵輸出摘錄）；根 `README.md` 加 Phase 5 段（examples 怎麼跑、`node scripts/phase5-demo.mjs`、已知限制：skills 的 MCP 寫入路徑與 `sw record` 的 CLI 決策記錄是並行兩軌，走 MCP 路徑時需自行補跑 `sw record`；reverse 路徑屬 Phase 6）；`docs/specs/09-ACCEPTANCE-CRITERIA.md` Phase 5 五條勾選＋證據行。 | docs: phase 5 acceptance |

## Risks

- **spec-core dist 過期**：demo 的 store 操作經 tsx 直接 import `packages/spec-core/src`（而非 dist），避免 build 產物落後原始碼；若 src import 鏈拉進 native 依賴（tree-sitter）導致變慢，改為只 import store/digest 兩個模組。
- **drift 誤報**：citation 用全檔 range（1..lineCount）＋對應 digest，scan 後 facts 與 digest 一致就不會誤報 changed/moved；若 drift 仍報 unverifiable（empty digest），示範中以「先補 citations 再跑 verify --store」順序化解。
- **node --test 偵測**：test 檔命名 `counter.test.js` 且 workspace 有 `package.json {"type":"module"}`，`node --test` 由 CLI 進程 cwd（workspace）递归偵測；demo 明確傳 `--test-cmd "node --test"` 不依賴預設 pnpm test。
- **ESM/CJS 邊界**：範例全部 `.js`＋type:module；demo 腳本本身是 `.mjs` 不受影響。