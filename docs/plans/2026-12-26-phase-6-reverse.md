# Phase 6 Plan — Reverse 路徑與銜接

- **Branch**: `phase-6-reverse`
- **Date**: 2026-12-26
- **Source of truth**: `docs/specs/08-IMPLEMENTATION-PHASES.md`（Phase 6 段）、`docs/specs/09-ACCEPTANCE-CRITERIA.md`（Phase 6 驗收）、`docs/specs/05-SPEC-STORE-INTEGRATION.md`（store 生命週期）

## Goal

把 wagui 的 reverse（從既有 code 抽取 specs）路徑接進 superwagui 的同一套 pipeline：scan facts → mine candidates → citation 驗證 → seed 進 store（under_review／unknown）→ 人工 review（confirm 受 source-verification gate 保護）→ **銜接 forward**（confirmed specs 經 `sw record specs --ids`＋`sw record plan` 進入正式開發流程）。 mining 本身是 host model 的工作（對應 wg-reverse skill 的批量採礦），本 phase 把「機械部分」（scan、seed、review、coverage、dossier、銜接）做成 CLI 可重複執行的命令，並用一個小 fixture codebase 示範整條路徑。

驗收對應（09-ACCEPTANCE-CRITERIA.md Phase 6）：

1. Reverse 路徑有文件與至少一個示範 → Task 5＋6（`examples/reverse-demo/`＋`scripts/phase6-demo.mjs`＋`docs/specs/11-REVERSE-PATH.md`）
2. 從 code 抽取出的 specs 能進入 review，並在確認後被後續 plan/task 使用 → Task 2＋3＋5（seed→review confirm→`sw record specs/plan` 引用 mined ids，`sw validate-plan` 通過）
3. 與 forward 流程的銜接點有說明 → Task 6（文件「銜接點」節＋README）

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | 本 plan 文件。 | docs: phase 6 plan |
| 2 | `packages/orchestration/src/cli.ts` 新增 `sw scan` 與 `sw seed` 子命令＋`src/reverse-seed.ts` 模組。`sw scan <repo> [--out <facts.json>]`：包 `scanRepo({repoRoot, outPath})`，印 fileCount/factCount/byLanguage/skipped 摘要；repo 不像 code root（`looksLikeCodeRoot` false）時警告但不中斷。`sw seed <candidates.json> --store <root> [--repo <repoRoot>]`：讀 candidates（`SpecCandidateSchema` 陣列，非法→exit 1 列明細）；用 `verifyCandidates(candidates, repoRoot)` 驗 citations；mapping：verified→SpecNode(status `under_review`)、unverified→status `unknown`（unknown discipline：永不 silently drop，进 rework pool）；SpecNode 補齊 schema 必填（title 取 statement 首句、nature `technical`、origin `inferred`、confidence 0.7、sources 加 `certainty:'static'`、edges/review 空陣列）；store 不存在時 `SpecStore.open(root,{create:true, sourceRoot:repoRoot})`（sourceRoot 讓後續 `sw verify --store` 能验 citations）；逐筆 `store.upsert`，印每筆 verdict＋`passRate` 摘要。測試（`tests/orchestration/cli.test.ts` 新 describe）：scan 印出 facts 計數；seed verified→under_review 可 list、broken digest→unknown；非法 candidate→exit 1。 | feat(cli): sw scan + sw seed |
| 3 | `sw review` 子命令（list/confirm/reject）。`list [--store <root>] [--status <s>] [--limit N]`（默认 under_review；印 id/title/ears 摘要）；`confirm <id> --by <who> [--note]`：`store.transition(id,'confirmed',{by,note})`，被 gate 拒（`no_sources`/`unverified_sources`）時印原因 exit 1；`reject <id> --by <who> --note <reason>`：note 必填否則 exit 2，transition 到 `unknown`。測試：confirm verified spec 成功且 `sw review list --status confirmed` 可见；confirm unknown spec 被拒 exit 1 含 reason；reject 缺 --note exit 2。 | feat(cli): sw review subcommand |
| 4 | `sw coverage` 與 `sw dossier` 子命令（08 工作項目 4「若時間允許」）。`sw coverage --store <root> --facts <facts.json> [--module <m>] [--kind <k>]`：`loadFacts`＋`store.list()`→`computeCoverage`，印 denominator/covered/gaps 數與前 10 筆 gap；`sw dossier --store <root> --out <dir> [--format md\|html\|both]`：包 `exportDossier`，印產物路徑。測試：coverage 對 seed 過的 store 印出 covered>0；dossier 產出檔案存在。 | feat(cli): sw coverage + sw dossier |
| 5 | `examples/reverse-demo/`：小 fixture codebase＋烘焙好的 mining 產物＋端到端 demo。`target/`：3 個小 JS 檔（如 `slugify.js`/`clamp.js`/`retry.js`，各含 1-2 個 export function，無依賴、`type:module`）；`candidates.json`：模拟 mining 產出的 EARS candidates（id 合規、sources 指向 target/ 實際行range、digest 用 `computeDigest` 實際計算後烘焙——mining 是 host model 工作，demo 烘焙其產出；**含一筆刻意 broken digest 的 candidate** 示範 unknown discipline）；`plan.json`：tasks 的 spec_ids 引用 mined ids（示範銜接後 plan 合法）；`README.md`（ walkthrough＋銜接點說明）。`scripts/phase6-demo.mjs`：scan target→seed（印 pass rate，broken 進 unknown）→review list（under_review）→confirm 一筆未驗證的被拒（先示範 gate）→confirm verified 全過→reject broken（或留 unknown 展示）→**銜接 forward**：`sw record design/specs --ids <confirmed>/plan --store`→`sw validate-plan` 通過→`sw verify --store` citations 全過→coverage＋dossier 產出→印 `PHASE6 DEMO PASS`。 | test(examples): phase 6 reverse demo |
| 6 | 文件與驗收：`docs/specs/11-REVERSE-PATH.md`（reverse 路徑全貌：scan/mine/seed/review/confirm 各步、unknown discipline、與 forward 的銜接點：confirmed→`sw record specs --ids`＋`sw record plan`→validate-plan→正常 lifecycle）；`packages/skills/sw-reverse/SKILL.md`（觸發條件/輸入/輸出/失敗行為，對應通用驗收規則 2）；根 `README.md` 加 Phase 6 段；`docs/specs/09-ACCEPTANCE-CRITERIA.md` Phase 6 三條勾選＋證據行。 | docs: phase 6 acceptance |

## Risks

- **digest 烘焙與 fixture 不同步**：candidates.json 的 digest 若與 target/ 檔案實際內容不符，seed 會全部 unverified。緩解：烘焙腳本直接用 `computeDigest` 對 commit 進 repo 的 fixture 計算；demo 開跑前先 locally 跑一遍 seed 確認 pass rate 如預期（含那筆 intentionally broken）。
- **sourceRoot 語意**：store 的 citation 路徑相對於 sourceRoot（target/），而 forward session 的 store 在 Phase 5 範例是 workspace 根。reverse-demo 的 store 獨立於 forward workspace（`--store` 明確帶路徑），`sw verify --store <root>` 用 store 自己的 sourceRoot，兩邊不互相污染。
- **id 命名空間衝突**：mined ids（如 `slugify.ascii`）與 forward 範例 ids 不同前綴，`sw record specs --ids` 的 store 驗證以 --store 指到的 store 為準，無衝突。
- **spec-core dist 過期**：同 Phase 5——orchestration 測試經 tsx import spec-core src；若改到 spec-core src 需重建 dist。本 phase 預期不改 spec-core（只包公認 exports）。