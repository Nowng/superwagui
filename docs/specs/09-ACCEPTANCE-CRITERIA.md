# 09. Acceptance Criteria

本文件定義每個 Phase 的通過條件。  
Coding agent 在宣稱「Phase X 完成」之前，必須逐項對照並滿足。

## Phase 0 驗收

- [ ] Repo 可以成功 `pnpm install`
- [ ] 存在 `packages/orchestration`、`packages/skills`、`packages/core`（可為空殼）
- [ ] 存在 MIT LICENSE
- [ ] 根 README 說明專案目標、與 superpowers/wagui 的關係、目前階段
- [ ] 本規格文件集被納入專案（例如 `docs/specs/`）
- [ ] 已書面記錄採用的整合策略（依賴或 vendor）

## Phase 1 驗收

- [ ] 狀態機實作了 `03-CORE-WORKFLOW.md` 中定義的主要狀態
- [ ] 非法狀態轉換會被拒絕，並回傳清楚錯誤
- [ ] 至少實作以下 gate 的邏輯介面與基本行為：
  - `has_approved_design`
  - `specs_bound`
  - `plan_has_spec_ids`
  - `tests_pass`（可先 mock）
  - `no_blocking_drift`（可先 mock）
- [ ] `sw-pipeline-status` 能回報目前狀態與未通過的 gate
- [ ] 有單元測試覆蓋狀態轉換與 gate
- [ ] 測試全部通過

## Phase 2 驗收

- [x] 能開啟 / 使用 Spec Store（整合 wagui 能力）
- [x] `sw-bind-design-to-specs`：
  - 輸入一份簡單 Design 後，能產出非空的 `spec_ids[]`
  - 失敗時有明確錯誤訊息
- [x] `sw-plan-with-specs`：
  - 產出的每個 task 都包含 `spec_ids`
  - 若有 task 缺少 `spec_ids`，驗證會失敗
- [x] 狀態機在 SPEC_BINDING / PLANNING 階段會使用上述能力
- [x] 至少有一個自動化測試或可重複腳本示範「design → specs → plan」
- [x] 測試通過

## Phase 2.5 驗收（方向修正：vendor + 內建 swg_* MCP server + skills 收編）

- [x] wagui core vendored 為 `packages/spec-core`（@superwagui/spec-core），vendored 測試全過；core 狀態機與 confirmed gate 零修改
- [x] wagui mcp vendored 為 `packages/spec-mcp`（@superwagui/spec-mcp），16 個工具全部 `wg_*` → `swg_*`，handler 邏輯不改
- [x] `node packages/spec-mcp/dist/index.js` 可啟動 stdio server（"[superwagui-mcp] listening on stdio"）
- [x] demo 腳本（`scripts/phase2-demo.mjs`）改走內建 server，全流程不依賴 `repo/wagui` 或外部安裝；PHASE2 DEMO PASS（含硬軌負例）
- [x] skill 契約（sw-bind-design-to-specs / sw-plan-with-specs）改用 `swg_*`
- [x] superpowers 15 個 skills 收編進 `packages/skills/`（原名保留），`superpowers:` 殘留引用已清除（grep 歸零）
- [x] `NOTICE.md` 齊備雙上游 MIT 聲明（wagui © 2026 Nowng、superpowers © 2025 Jesse Vincent）
- [x] `pnpm test`（35 files / 237 tests）/ `pnpm typecheck` / demo 全過

已知限制：superpowers 的 SessionStart bootstrap（`.pi/extensions/superpowers.ts`）未收編，屬 Phase 4 範圍。

## Phase 3 驗收

- [x] `sw-verify-before-finish` 會執行（或呼叫）：
  - [x] 測試（`sw verify --test-cmd <cmd>`，預設 `pnpm test`）
  - [x] citation verification（`verifyStoreSpecs`：存在＋行-range＋digest）
  - [x] drift check（`scanRepo`＋`checkDrift`：changed/moved/missing）
- [x] 當 drift 或 citation 失敗時，pipeline **不能**進入 DONE
  - `gates.ts` 的 `citations_ok` / `no_blocking_drift` gate 把守 FINISHING→DONE；`sw status` 實測 blocked（override 測試覆蓋）
- [x] 支援人類 override，且 override 必須寫入可查的記錄（理由、時間、操作者）
  - `sw override <gate> --by <who> --reason <why>`；`OverrideRecord{gate,by,reason,at}` 持久化於 session `ctx.overrides`；by/reason 空白的記錄無效（gate 仍 blocked）
- [x] 失敗時回傳可行動的修復建議
  - 每個失敗 check 附 `detail`＋`suggestions`（citations 列出失敗 spec id 與 `swg_spec_upsert` 修復途徑；drift 列出 finding 種類；tests 给出 `sw override tests_pass` 提示）
- [x] 有測試覆蓋「失敗阻擋」與「成功放行」兩種路徑
  - 阻擋：無 store root、測試指令失敗、真實 drift（mining 後改code）；放行：green store 三检查全過、有效 override 解 blocked
- [x] 測試通過（37 files / 287 tests，`pnpm test`；`pnpm typecheck` 全綠）

Phase 3 deliverables:
- `packages/orchestration/src/verification.ts` — `runVerification`（tests/citations/drift 三检查＋suggestions）
- `packages/orchestration/src/pipeline.ts` — `recordVerification` 把检查結果映射到 gate ctx flags＋audit event
- `packages/orchestration/src/cli.ts` — `verify` / `override` 子命令
- `packages/orchestration/src/gates.ts` — `citations_ok` / `no_blocking_drift` gate 與 `hasValidOverride`
- `packages/skills/sw-verify-before-finish/` — skill 契約（含 override 屬人類決定、agent 不可自助）

已知限制：drift check 需要 store source root 看着像 code repo（`looksLikeCodeRoot`），否則報告 unverifiable 而非硬失敗；override 記錄存於 session ctx（`session.json`），可查但非獨立 ledger 檔。

## Phase 4 驗收

- [x] 存在 `sw-using-superwagui` bootstrap，內容包含強制流程宣告
  - `packages/skills/sw-using-superwagui/SKILL.md`：`<EXTREMELY_IMPORTANT>` 包圍的強制流程宣告（新開發請求第一步看狀態、IDLE 先 `sw advance CLARIFYING` 而非直接寫 code）＋state machine 摘要＋gate/override 規則＋狀態→skill 路由表＋red flags
- [x] 至少在一個目標 harness（pi）上可以安裝並在新 session 生效
  - 實測 `HOME=$(mktemp -d) pi install <repo>` exit 0；`pi list` 列出 package；`pi extensions list` 顯示 `extensions/pi/index.ts` 已啟用（[x]）；注入邏輯由 `tests/extensions/pi.test.ts`（fake pi harness）覆蓋：session_start/compact 後注入 marker、不重複注入
- [x] 新開發請求會被引導進入 CLARIFYING（而不是直接寫 code）——至少在文件與示範中可重現
  - `node scripts/phase4-demo.mjs` 全綠（PHASE4 DEMO PASS）：IDLE → `sw advance CLARIFYING` → 狀態變 CLARIFYING；非法跳轉 CLARIFYING→REVIEWING exit 1＋legalNext；並印出 bootstrap 強制流程宣告片段
  - `sw advance` 子命令（`packages/orchestration/src/cli.ts`）：ILLEGAL_TRANSITION exit 1、GATE_BLOCKED exit 1＋列 blocking gates、unknown state exit 2
- [x] 安裝步驟有文件
  - `README.md` Phase 4 段：`pi install <repo>` 與 repo-local 兩種方式＋驗證步驟；`packages/skills/README.md` 補齊全部 sw-* skills
- [x] 能用 `sw-pipeline-status` 觀察狀態
  - `sw-pipeline-status` skill（Phase 1）＋`sw status` CLI：印 state/legalNext/blocked；demo step 1/3 實測 IDLE→CLARIFYING 狀態可觀察

已知限制：pi session 層級的实际注入驗證需真實 provider session（fake-pi 測試固定了依賴的最小表面：`on` 註冊、handler 回傳 `{messages}`）；`pi.skills` glob 展開以 `pi extensions list`＋package 註冊為間接證據。

## Phase 5 驗收

- [x] `examples/` 中有一個完整可重現的小專案示範
  - `examples/counter-service/`：requirements.md（4 種 EARS 型）、design.md、specs-drafts.json（4 條）、plan.json（spec_ids）、src/counter.js、test/counter.test.js（node:test 4 cases）、build-store.ts、README.md（手動 walkthrough）、RUNLOG.md（實跑錄）
- [x] 示範涵蓋：需求 → design → bind specs → plan（含 spec_ids）→ 實作 → verify → finish
  - `scripts/phase5-demo.mjs` steps 1–8 全链：gate breakpoint 拒未記錄的 advance、TDD red/green、store build（4 specs citing src/counter.js:4-29）、verify 三 checks 全過、最終 DONE（RUNLOG.md 有錄）
- [x] 依文件操作可以走完快樂路徑
  - 2026-12-26 依 `examples/counter-service/README.md` Manual walkthrough 逐條實跑：red → record design/specs/plan → green 4/4 → build-store → verify → VERIFYING → REVIEWING → FINISHING → DONE，`sw status` 印 DONE
- [x] 根 README 更新了使用方式與目前進度
  - README.md Phase 5 段：example 內容、`sw record` 語意、demo 指令、已知限制（MCP 與 CLI 兩軌並行；reverse 屬 Phase 6）
- [x] 已知限制有寫清楚
  - README Phase 5 已知限制＋RUNLOG 環境備註；Phase 6 reverse 路徑明示未開始

## Phase 6 驗收（已執行）

- [x] Reverse 路徑有文件與至少一個示範
  - `docs/specs/11-REVERSE-PATH.md`（全貌圖、各步語意、unknown discipline、已知限制）＋`packages/skills/sw-reverse/SKILL.md`（觸發/輸入/輸出/失敗行為）
  - `examples/reverse-demo/`（target 4 functions、candidates 3 verified + 1 broken digest、rework payload、plan.json、README walkthrough）＋`scripts/phase6-demo.mjs`（輸出 `PHASE6 DEMO PASS`，2026-12-26 實跑 green）
- [x] 從 code 抽取出的 specs 能進入 review，並在確認後被後續 plan/task 使用
  - seed 後 verified 落 `under_review` 進 review queue、broken digest 落 `unknown`；`confirm` unknown 被 gate 拒（exit 1）；rework seed 走 `unknown → under_review` 後 confirm 成功；`record specs --ids`（4 條）→`record plan`（3 tasks）→`validate-plan` passed→verify citations 4/4、drift clean、coverage 4/4
- [x] 與 forward 流程的銜接點有說明
  - `11-REVERSE-PATH.md` §11.5（record specs/record plan/validate-plan 三步）＋`examples/reverse-demo/README.md`「The junction point」節＋根 README Phase 6 段

## Phase 7 驗收（Phase 7 plan 提案，2026-12-26）

> 規格缺口記錄：Phase 7 在 08 只有條列、無專屬 spec 文件，以下標準由
> `docs/plans/2026-12-26-phase-7-multi-harness-polish.md` 提案，依執行規則 4 記錄。

- [x] `sw help` 列出所有 subcommand；unknown subcommand 給近似建議；session 檔損壞時給可操作的錯誤訊息
  - `sw help` 列 15 個 subcommand（cli.ts SUBCOMMANDS）；unknown → editDistance 近似建議（cli.ts suggestSubcommand）；corrupt session → `session file corrupt` 可操作錯誤（cli.ts:247/320）＋tests cli.test.ts:1128/1170（commit 59341ac）
- [x] `sw doctor` 能診斷常見問題（session 缺漏/損壞、store 無法開啟、facts 缺少或過期、gate 阻擋原因、unknown pool）並輸出可操作提示
  - `sw doctor`（cli.ts runDoctor，commit 59341ac）逐項檢查 session/store/facts/gates/unknown pool 並印提示
- [x] Fast path 有嚴格判斷標準與記錄機制（`sw fastpath`），`sw-fast-path` skill 存在且寫清觸發條件/輸入/輸出/失敗行為
  - `sw fastpath --by --reason [--store --scope]`（cli.ts runFastpath：FASTPATH_MIN_REASON=10、scope 與 cited sources 相交→exit 1）；`packages/skills/sw-fast-path/SKILL.md`；`pipeline.recordFastpath`（commit 43b4502）
- [x] Claude Code 與 Cursor 整合模板存在、JSON 配置有效、限制有標明（06 §6.5）
  - `extensions/claude-code/{settings.template.json,session-start.mjs}`、`extensions/cursor/{superwagui-rules.mdc,mcp.template.json}`、`docs/specs/12-MULTI-HARNESS.md`（§限制 4 條）；tests/extensions/templates.test.ts 6 tests（commit 4ffda82）
- [x] 大 repo 效能測試腳本存在且結果有記錄（非強制 gate）
  - `scripts/perf-large-repo.mjs`＋`docs/perf/baseline.json`（200 檔/2000 函數：scan 72ms、seed 15ms、verify 12ms、coverage 2ms、drift 3ms；含環境註記）（commit fcd32bc）
- [x] CONTRIBUTING.md 存在；根 README「目前進度」更新；00 索引更新
  - `CONTRIBUTING.md`（iron rules/指令/workflow/測試慣例）；根 README「Phase 7 — multi-harness & polish ✅」段；`docs/specs/00-README.md` 導覽表加 12-MULTI-HARNESS.md 列

## 通用驗收規則（所有 Phase）

1. 不得刪除或繞過本規格中定義的強制 gate（除非規格本身被更新）。
2. 所有公開 skill 的 SKILL.md 必須寫清觸發條件、輸入、輸出、失敗行為。
3. 宣稱完成某 Phase 時，必須在 PR / commit message 或進度文件中列出對應的驗收勾選結果。
4. 若某項暫時無法完成，必須標記為已知限制，而不是默默省略。
