# Phase 4 Plan — Bootstrap 與自動化觸發

- **Branch**: `phase-4-bootstrap`
- **Date**: 2026-12-26
- **Source of truth**: `docs/specs/08-IMPLEMENTATION-PHASES.md`（Phase 4 段）、`docs/specs/09-ACCEPTANCE-CRITERIA.md`（Phase 4 驗收）、`docs/superpowers/specs/2026-12-26-superwagui-design.md`（dual-track enforcement 決議）

## Goal

減少人工提醒，讓新 session 與新請求自動進入正確流程。照 design spec 的 dual-track 決議：pi 類 harness 無法物理攔截 tool calls，因此 **block 在 completion-claim 與 state-advance 點**（hard track 已由 Phase 1–3 的 orchestration API 做到），Phase 4 補上 **soft track**：bootstrap skill ＋ pi extension 在 session 開始時注入強制流程宣告，並提供可機械執行的 `sw advance` 路徑讓「新開發請求 → CLARIFYING」可重現。

驗收對應（09-ACCEPTANCE-CRITERIA.md Phase 4）：

1. 存在 `sw-using-superwagui` bootstrap，內容包含強制流程宣告 → Task 1
2. 至少在一個目標 harness（pi）上可以安裝並在新 session 生效 → Task 2＋3＋7
3. 新開發請求會被引導進入 CLARIFYING（至少在文件與示範中可重現）→ Task 1＋4＋6
4. 安裝步驟有文件 → Task 7
5. 能用 `sw-pipeline-status` 觀察狀態 → 已存在（Phase 1），Task 7 補文件鏈接

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | `packages/skills/sw-using-superwagui/SKILL.md`：bootstrap skill。frontmatter（name/description 含觸發字樣）＋強制流程宣告（EXTREMELY-IMPORTANT 風格，仿 superpowers:using-superpowers）：任何新開發請求第一步是 `sw-pipeline-status` 看狀態、IDLE 時先 `sw advance CLARIFYING` 而不是直接寫 code；state machine 摘要（11 狀態＋合法轉移）；gate/override 規則（gate 失敗＝停下來修，或人類記錄 override；agent 不得自行記錄）；各狀態 → skill 路由表（CLARIFYING→brainstorming、SPEC_BINDING→sw-bind-design-to-specs、PLANNING→sw-plan-with-specs、VERIFYING→sw-verify-before-finish、REVIEWING→requesting/receiving-code-review、FINISHING→finishing-a-development-branch）；red flags（「太小不值得走流程」「用戶著急」等合理化藉口之反制）。 | feat(skills): sw-using-superwagui bootstrap |
| 2 | `extensions/pi/index.ts`：pi extension，structural `ExtensionAPI` type（不 import pi 套件，仿 wagui extension 做法）。行為仿 `repo/superpowers/.pi/extensions/superpowers.ts`：`session_start`/`session_compact` 設 injectBootstrap=true；`context` handler 在 messages 未含 marker 時，於開頭 compactionSummary 之後插入 role:"user" 的 bootstrap 訊息（不回寫 history，所以每次 provider request 都注入）；內容＝讀 `packages/skills/sw-using-superwagui/SKILL.md` → strip frontmatter → 包 `<EXTREMELY_IMPORTANT>` ＋ marker 字串 `superwagui:sw-using-superwagui bootstrap` ＋ pi tool mapping 段（小寫工具 read/write/edit/bash、用 read 載 SKILL.md 取代 Skill tool、無標準 subagent 工具時用 acp_delegate 或自行作）；快取內容、檔案缺失時軟失敗（回 null 不安裝）。附 `tests/extensions/pi.test.ts`：fake pi harness 擷取 handlers；assert session_start 後 context 注入位置正確、含 marker；重複 context 不重複注入；session_compact 後重新注入；marker 已存在時不插入。 | feat(pi): bootstrap extension injecting sw-using-superwagui |
| 3 | 根 `package.json` 加 pi package manifest（仿 wagui）：`keywords` 含 `"pi-package"`；`pi.extensions: ["./extensions/pi/index.ts"]`、`pi.skills: ["./packages/skills/*/SKILL.md"]`；`files: ["extensions/", "packages/skills/", "README.md", "docs/"]`。與 Task 2 同一 commit。 | （同 Task 2） |
| 4 | `packages/orchestration/src/cli.ts` 新增 `advance <STATE>` 子命令：無 session 檔時建立新 session（與 status 同路徑）；`pipeline.advance(state)`；成功→save session、印出新狀態與 legalNext、exit 0；`ILLEGAL_TRANSITION`→印原因＋legalNext、exit 1；`GATE_BLOCKED`→印被封鎖的 gates 與原因、exit 1；STATE 不在 PIPELINE_STATES→印合法狀態清單、exit 2。附測試（tests/orchestration/cli.test.ts 新增 describe）：IDLE→CLARIFYING 成功且 status 顯示 CLARIFYING；IDLE→PLANNING 非法 exit 1；FINISHING→DONE 未過 gate 時 GATE_BLOCKED exit 1。 | feat(cli): advance subcommand |
| 5 | `scripts/phase4-demo.mjs`：可重現示範（仿 scripts/phase2-demo.mjs 風格，用 tsx spawn CLI）：開暫態 workspace → `sw status`（IDLE）→ 模擬新開發請求 → `sw advance CLARIFYING` → `sw status` 顯示 CLARIFYING＋引導字樣 → 示範非法跳轉被拒（exit 1＋legalNext）→ 印出 bootstrap skill 的強制流程宣告片段。全部通過印 PASS、任何步驟失敗 exit 非零。 | feat(scripts): phase 4 demo |
| 6 | 文件：README.md 加 Phase 4 段（bootstrap 是什麼、pi 安裝方式 `pi install <repo路徑>` 或手動註冊、驗證步驟：新 session 觀察 bootstrap 注入／跑 `node scripts/phase4-demo.mjs`／`sw status`）；`packages/skills/README.md` 補上 `sw-using-superwagui` 與漏列的 `sw-verify-before-finish`。 | docs: phase 4 install + usage docs |
| 7 | 驗證＋驗收文件：`pnpm test` 全綠、`pnpm typecheck` 全綠；實際 `pi install` 測試（用 scoped HOME 如 `HOME=$(mktemp -d) pi install <repo>` 避免污染使用者環境；確認 package 註冊成功、extension/skills 被發現；若離線限制導致失敗，記錄替代驗證方式）；更新 `docs/specs/09-ACCEPTANCE-CRITERIA.md` Phase 4 五條勾選＋證據行。 | docs: phase 4 acceptance |

## Risks

- **pi manifest glob 語義**：`pi.skills` 路徑相對於 package root；`packages/skills/*/SKILL.md` 是否被正确展開需以實際 `pi install` 驗證（Task 7）。若 glob 不被支援，改列明確路徑或調整目錄佈局。
- **ExtensionAPI 契約**：以 structural type＋superpowers.ts 為依據；pi 版本（0.13.18）的 `context` event 契約若不同，以fake-pi 測試固定我們依賴的最小表面（`on` 註冊、handler 回傳 `{messages}`）。
- **`pi install` 離線/環境依賴**：實測若因網路或環境失敗，降级為「文件化手動驗證步驟＋demo 腳本可重現」，並在驗收文件註記。
- **CLI dispatch 風格**：cli.ts 非 switch-case；新增 advance 需沿現有用法（parseFlags＋if/else 链），避免大重構。