# Phase 7 Plan：多 Harness 與打磨

- **Branch**: `phase-7-polish`
- **Date**: 2026-12-26
- **Source of truth**: `docs/specs/08-IMPLEMENTATION-PHASES.md` §Phase 7、`03-CORE-WORKFLOW.md` §3.3（Fast Path）、`04-SKILLS-AND-TRIGGERS.md` §C（sw-fast-path）、`06-AUTOMATION-AND-HOOKS.md` §6.5（harness 對應）、`07-DIRECTORY-STRUCTURE.md`（extensions/ 各 harness）、`02-ARCHITECTURE.md` §2.6（harness 優先序 pi → Claude Code）

## 規格缺口記錄（執行規則 4）

Phase 7 在規格中只有條列（08 §Phase 7），**沒有專屬 spec 文件，09-ACCEPTANCE-CRITERIA.md 也沒有 Phase 7 驗收段**。另外兩處規格要求尚未實作：

1. `04-SKILLS-AND-TRIGGERS.md` §C 與 `07-DIRECTORY-STRUCTURE.md` §7.1 都要求 `sw-fast-path` skill——目前 `packages/skills/` 缺失。
2. `03-CORE-WORKFLOW.md` §3.3 要求「Orchestration 應記錄使用了 fast path 的理由」——目前 orchestration 沒有 fast path 記錄機制。

**修改建議**：本 plan 提出 Phase 7 驗收標準（下方），隨 T1 寫入 09 並標記「（Phase 7 plan 提案，2026-12-26）」，之後逐條勾選附證據。不默默偏離規格。

## Goal

把 Phase 7 五條項目落成具體、可測試的交付物；無法在本環境驗證的東西（Claude Code / Cursor 實際行為）以模板＋文件交付並明示限制（06 §6.5）。

## 提議的 Phase 7 驗收標準（寫入 09）

- [ ] `sw help` 列出所有 subcommand；unknown subcommand 給近似建議；session 檔損壞時給可操作的錯誤訊息
- [ ] `sw doctor` 能診斷常見問題（session 缺漏/損壞、store 無法開啟、facts 缺少或過期、gate 阻擋原因、unknown pool）並輸出可操作提示
- [ ] Fast path 有嚴格判斷標準與記錄機制（`sw fastpath`），`sw-fast-path` skill 存在且寫清觸發條件/輸入/輸出/失敗行為
- [ ] Claude Code 與 Cursor 整合模板存在、JSON 配置有效、限制有標明（06 §6.5）
- [ ] 大 repo 效能測試腳本存在且結果有記錄（非強制 gate）
- [ ] CONTRIBUTING.md 存在；根 README「目前進度」更新；00 索引更新

## Tasks

| # | Task | Commit |
|---|------|--------|
| T1 | Plan 文件＋規格缺口記錄＋09 提議驗收段 | `docs: phase 7 plan` |
| T2 | CLI 打磨：`sw help`、`sw doctor`、unknown subcommand 建議、corrupt session / invalid JSON 錯誤訊息改善＋測試 | `feat(cli): help, doctor, actionable error messages` |
| T3 | Fast path：`pipeline.recordFastpath`＋`sw fastpath`（嚴格標準：reason 必填且 ≥10 字元；--store 時 --scope 必填且不得與 citation 路徑相交）＋`sw-fast-path` skill＋測試 | `feat(orchestration): logged fast path + sw-fast-path skill` |
| T4 | 多 harness：`docs/specs/12-MULTI-HARNESS.md`（支援矩陣＋限制）＋`extensions/claude-code/`（SessionStart hook 模板＋settings 模板＋session-start.mjs）＋`extensions/cursor/`（rules 模板＋mcp 模板）＋模板有效性測試 | `feat(integrations): claude code + cursor templates` |
| T5 | 效能：`scripts/perf-large-repo.mjs`（產生合成大 repo，量測 scan/seed/verify/coverage/drift）＋記錄基線至 `docs/perf/` | `test(perf): large repo benchmark + baseline` |
| T6 | 社群文件：CONTRIBUTING.md＋根 README Phase 7 段＋00 索引＋09 驗收勾選附證據 | `docs: phase 7 acceptance` |

## Risks

- Claude Code / Cursor 模板無法在本環境 e2e 驗證 → 只測「JSON 有效、hook 腳本輸出合法、檔案存在」，文件明示「模板、未在本環境實測」。
- 效能數字機器相依 → 記錄為基線（附環境備註），不作強制 gate。
- `sw doctor` 的 citation spot-check 需要 `--repo`；缺省時跳過並提示。