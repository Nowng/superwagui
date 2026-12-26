# superwagui

superwagui integrates two MIT-licensed tools into one enforced development pipeline:

- **[superpowers](https://github.com/obra/superpowers)** — process discipline for coding agents (brainstorming → design → plan → TDD implement → review → verify → finish).
- **[wagui](repo/wagui)** — spec-store truthfulness: EARS-style spec nodes mined from or written for code, with citation verification, lifecycle gating, and drift reports.

The idea: superpowers' process gates and wagui's spec store under a single
orchestration pipeline that **refuses to advance** (or to claim "done") when a
gate fails — e.g. tasks without `spec_ids`, broken citations, or blocking drift.

## Relationship to the upstream tools

- **Vendor strategy (Phase 2.5 revision)**: users install superwagui only —
  they never install superpowers or wagui separately. wagui's spec-store
  engine is vendored into `packages/spec-core/` and its MCP server into
  `packages/spec-mcp/`, where all 16 tools are renamed **`wg_*` → `swg_*`**
  (e.g. `swg_store_open`, `swg_spec_upsert`, `swg_verify_citations`) to avoid
  namespace collisions. superpowers' 15 process skills are vendored into
  `packages/skills/` under their original names. See `NOTICE.md` for
  attributions and `docs/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`.
- The vendored wagui core's state machine and `confirmed` citation-verified
  gate are **never modified** (the iron rule from the original Approach C
  decision is preserved); superwagui keeps its own orchestration-level
  pipeline state and spec maturity view.
  See `docs/superpowers/specs/2026-12-26-superwagui-design.md`.
- Upstream reference trees live under `repo/` (superpowers, wagui) and are
  **not** committed; they exist only as reading material during development.

## Spec documents

- Idea specs: `docs/specs/00-README.md` … `docs/specs/10-CODING-AGENT-INSTRUCTIONS.md`
- Approved design: `docs/superpowers/specs/2026-12-26-superwagui-design.md`
- Implementation plans: `docs/superpowers/plans/`, `docs/plans/`

## Progress

Checkboxes mirror `docs/specs/09-ACCEPTANCE-CRITERIA.md`.

### Phase 0 — skeleton
- [x] Repo 可以成功 `pnpm install`
- [x] 存在 `packages/orchestration`、`packages/skills`、`packages/core`（可為空殼）
- [x] 存在 MIT LICENSE
- [x] 根 README 說明專案目標、與 superpowers/wagui 的關係、目前階段
- [x] 本規格文件集被納入專案（`docs/specs/`）
- [x] 已書面記錄採用的整合策略（依賴或 vendor）

### Phase 1 — state machine + gates
- [x] 狀態機實作了 `03-CORE-WORKFLOW.md` 中定義的主要狀態
- [x] 非法狀態轉換會被拒絕，並回傳清楚錯誤
- [x] gate 邏輯介面與基本行為（has_approved_design / specs_bound / plan_has_spec_ids / tests_pass / no_blocking_drift）
- [x] `sw-pipeline-status` 能回報目前狀態與未通過的 gate
- [x] 有單元測試覆蓋狀態轉換與 gate
- [x] 測試全部通過

### Phase 2 — spec store integration (wagui)
- [x] 能開啟 / 使用 Spec Store（整合 wagui 能力）
- [x] `sw-bind-design-to-specs`：產出非空 `spec_ids[]`；失敗有明確錯誤訊息
- [x] `sw-plan-with-specs`：每個 task 含 `spec_ids`；缺少時驗證失敗
- [x] 狀態機在 SPEC_BINDING / PLANNING 階段使用上述能力（`plan_has_spec_ids` gate 改走 `validatePlanBinding`）
- [x] 自動化測試＋可重複腳本示範「design → specs → plan」（vitest＋`scripts/phase2-demo.mjs` 真實 MCP 往返）
- [x] 測試全部通過

Phase 2 deliverables:
- `packages/orchestration/src/spec-binding.ts` — design→spec draft 驗證層（id/枚舉/confidence 檢查、`validatePlanBinding`）
- `packages/orchestration/src/cli.ts` — `validate-specs` / `validate-plan` 子命令（硬軌驗證入口）
- `packages/skills/sw-bind-design-to-specs/`、`packages/skills/sw-plan-with-specs/` — 兩個 skill 契約
- `scripts/phase2-demo.mjs` — 對內建 spec-mcp server 的可重複 demo（open store → upsert → query → 負例拒絕）
- 策略註記：wagui core state machine 與 `confirmed` citation-verified gate 未修改（Approach C）；demo 負例證實 store 會拒絕非法 id 與無 citation 的 `confirmed`（硬軌）。

### Phase 2.5 — vendor + built-in swg_* MCP server ✅
- [x] wagui core vendored 為 `packages/spec-core`（@superwagui/spec-core），vendored 測試全過
- [x] MCP server vendored 為 `packages/spec-mcp`，16 個工具 `wg_*` → `swg_*`，handlers 邏輯不改
- [x] `node packages/spec-mcp/dist/index.js` 可啟動 stdio server
- [x] demo 腳本改走內建 server，全流程不依賴 `repo/wagui` 或外部安裝
- [x] superpowers 15 個 skills 收編進 `packages/skills/`，無 `superpowers:` 殘留引用
- [x] `NOTICE.md` 齊備雙上游 MIT 聲明
- [x] `pnpm test` / `pnpm typecheck` / demo 全過

### Phase 3 — verification gates ✅
- [x] `sw-verify-before-finish` 執行測試＋citation verification＋drift check
- [x] drift/citation 失敗時 pipeline 不能進入 DONE（`citations_ok`/`no_blocking_drift` gate）
- [x] 人類 override 寫入可查記錄（`sw override <gate> --by --reason`；gate/by/reason/at 持久化，空白記錄無效）
- [x] 失敗時回傳可行動修復建議（每 check 附 detail＋suggestions）
- [x] 測試覆蓋「失敗阻擋」與「成功放行」兩路徑
- [x] 測試通過（37 files / 287 tests；typecheck 全綠）

Phase 3 deliverables:
- `packages/orchestration/src/verification.ts` — 三检查後端（tests/citations/drift）＋可行動建議
- `packages/orchestration/src/cli.ts` — `sw verify` / `sw override` 子命令
- `packages/orchestration/src/gates.ts` — DONE gate（citations_ok / no_blocking_drift）與有效 override 判定
- `packages/skills/sw-verify-before-finish/` — 「無通過報告不得宣稱完成」skill 契約

### Phase 4 — bootstrap 與自動化觸發 ✅
- [x] 存在 `sw-using-superwagui` bootstrap skill，內容含強制流程宣告（EXTREMELY_IMPORTANT 風格）
- [x] 至少一個目標 harness（pi）可安裝並在新 session 生效（repo-local extension＋`pi install` 步骤見下）
- [x] 新開發請求被引導進入 CLARIFYING（`node scripts/phase4-demo.mjs` 可重現）
- [x] 安裝步驟有文件（本節＋`packages/skills/README.md`）
- [x] 能用 `sw-pipeline-status`／`sw status` 觀察狀態

Phase 4 deliverables:
- `packages/skills/sw-using-superwagui/SKILL.md` — bootstrap skill：任何新開發請求第一步是看狀態、IDLE 時先 `sw advance CLARIFYING` 而不是直接寫 code；含 state machine 摘要、gate/override 規則、狀態→skill 路由表、red flags
- `extensions/pi/index.ts` — pi extension：session_start/session_compact 後在每次 provider request 的 context 注入 bootstrap（不回寫 history、不重複注入）
- `packages/orchestration/src/cli.ts` — `sw advance <STATE>` 子命令：IDLE→CLARIFYING 機械入口；非法跳轉 exit 1＋legalNext；gate 被封鎖時列出 blocking gates
- `scripts/phase4-demo.mjs` — 可重現示範：IDLE → advance CLARIFYING → 非法跳轉被拒 → 印出強制流程宣告

#### 安裝（pi）

```sh
# 方式一：pi package 安裝（repo 根 package.json 已標 pi-package manifest）
pi install /path/to/superwagui

# 方式二：repo-local（在 superwagui repo 內直接跑 pi，extension 由 pi.extensions 自動發現）
cd /path/to/superwagui && pi
```

驗證：新 session 開始時应看到 `superwagui:sw-using-superwagui bootstrap` marker 注入；或跑 `node scripts/phase4-demo.mjs` 確認全流程；`sw status` 觀察狀態。

### Phase 5 — end-to-end example & decision recording ✅

- `examples/counter-service/` — 最小可重現示範專案（in-memory counter）：requirements（4 種 EARS 型）→ design → bind specs（4 條 spec id）→ plan（含 spec_ids）→ TDD 實作 → verify → DONE。含 `README.md`（手動 walkthrough）、`RUNLOG.md`（實跑輸出錄）、`build-store.ts`（手動路徑用的 store -builder）
- `sw record design|specs|plan|review` — 把上游決策記成 auditable decision events；gates（has_approved_design、specs_bound、plan_has_spec_ids、review_done）由此消費。`--store` 可選：用真 store 驗證 spec ids / plan bindings
- `node scripts/phase5-demo.mjs` — 自動化 end-to-end demo：gate breakpoint、TDD red/green、store build、verify（tests + citations + drift）、狀態機走到 DONE；輸出 `PHASE5 DEMO PASS`

已知限制：
- skills 的 MCP 寫入路徑與 `sw record` 的 CLI 決策記錄是並行兩軌——走 MCP 路徑時需自行補跑 `sw record` 才能滿足 gates

### Phase 6 — reverse path (code → specs) ✅

- `docs/specs/11-REVERSE-PATH.md` — reverse 路徑全貌文件：scan → mine → seed → review → confirm → 銜接 forward；unknown discipline 與已知限制
- `packages/skills/sw-reverse/SKILL.md` — reverse skill（觸發條件/輸入/輸出/失敗行為）
- `examples/reverse-demo/` — 可重現示範：target codebase（4 functions）、mined candidates（3 verified + 1 broken digest）、rework payload、plan.json、README（手動 walkthrough + 銜接點 + rework discipline）
- `node scripts/phase6-demo.mjs` — 自動化 demo：scan → seed（broken 落 unknown）→ review confirm（gate 拒 unknown→confirmed）→ rework → 銜接 lifecycle → verify/coverage/dossier；輸出 `PHASE6 DEMO PASS`

已知限制：
- mining（facts → EARS candidates）是 host model 的工作；repo 提供 schema、驗證與烘焙好的示範產物，不含 LLM mining pipeline

### Phase 7 — multi-harness & polish ✅

- `sw help` / `sw doctor` — subcommand 清單＋unknown subcommand 近似建議；doctor 診斷 session/store/facts/gate/unknown pool 並給可操作提示；session 檔損壞給可操作錯誤
- `sw fastpath` — 嚴格標準下記錄跳過完整流程的決策（durable reason、scope 不得與 cited sources 相交）；`sw-fast-path` skill（觸發條件/輸入/輸出/失敗行為）
- 多 harness 模板：`extensions/claude-code/`（SessionStart hook 模板）、`extensions/cursor/`（rules＋MCP 模板）；支援矩陣與限制見 `docs/specs/12-MULTI-HARNESS.md`
- 效能：`scripts/perf-large-repo.mjs`（合成大 repo 的 scan/seed/verify/coverage/drift 計時）；基線 `docs/perf/baseline.json`（非強制 gate）
- `CONTRIBUTING.md` — 開發指南（iron rules、指令、workflow、測試慣例）

已知限制：
- Claude Code / Cursor 整合僅模板，未在本環境 e2e 實測（06 §6.5）
- perf 基線機器相依，比較需同 `--files`/`--fns` 條件