# 08. Implementation Phases

本專案分階段實作，每一階段都有明確可交付成果與驗收標準。  
Coding agent 必須**按階段順序**進行，完成並通過當前階段驗收後，才能進入下一階段。

## Phase 0：專案骨架與文件落地

**目標**：建立可運作的 repo 骨架，並把本規格目錄納入專案。

**工作項目**：
1. 初始化 pnpm workspace / TypeScript 專案。
2. 建立 `packages/orchestration`、`packages/skills`、`packages/core` 空殼。
3. 加入 LICENSE（MIT）、根 README、基本 CI（至少能跑 `pnpm install` 與空測試）。
4. 把本規格文件放入 `docs/specs/` 或同等位置。
5. 決定並記錄與 superpowers / wagui 的整合策略（依賴 or vendor）。

**交付物**：
- 可 clone 後 `pnpm install` 成功的 repo
- 目錄結構符合 `07-DIRECTORY-STRUCTURE.md` 的最小版本
- 根 README 說明專案目標與目前階段

**驗收**：見 `09-ACCEPTANCE-CRITERIA.md` Phase 0。

---

## Phase 1：Pipeline 狀態機 + 基本 Gate

**目標**：實作 Orchestration 核心，讓系統「知道自己在哪個階段」。

**工作項目**：
1. 實作狀態機（狀態定義、合法轉換、非法轉換拒絕）。
2. 實作主要 gate：
   - `has_approved_design`
   - `specs_bound`
   - `plan_has_spec_ids`
   - `tests_pass`（可先做介面）
   - `no_blocking_drift`（可先做介面）
3. 實作 `sw-pipeline-status` skill（能回報目前狀態與阻擋原因）。
4. 單元測試覆蓋狀態轉換與 gate 邏輯。

**交付物**：
- `packages/orchestration` 可被測試
- `sw-pipeline-status` 可用
- 測試通過

**驗收**：見 Phase 1 驗收標準。

---

## Phase 2：Spec Binding 與 Plan 強制關聯

**目標**：打通 Design → Spec Store → Plan（tasks 帶 spec_ids）這條線。

**工作項目**：
1. 整合 wagui 的 Spec Store 開啟與基本 CRUD（至少 upsert / get / query）。
2. 實作 `sw-bind-design-to-specs`：
   - 輸入 design
   - 輸出 `spec_ids[]`
3. 實作 `sw-plan-with-specs`：
   - 強制每個 task 包含 `spec_ids`
   - 產出後驗證
4. 把上述技能接到狀態機的 SPEC_BINDING 與 PLANNING 階段。
5. 測試：給定一份簡單 design，能產生 specs 與合法 plan。

**交付物**：
- 可運行的 bind 與 plan 包裝 skill
- 整合測試或腳本示範

**驗收**：見 Phase 2。

---

## Phase 2.5：Vendor + 內建 swg_* MCP server + skills 收編（方向修正）

**目標**：使用者只安裝一套 superwagui（不再安裝 superpowers / wagui）。

**工作項目**：
1. wagui core vendor 為 `packages/spec-core`；wagui mcp vendor 為 `packages/spec-mcp`，工具 `wg_*` → `swg_*`（core 狀態機與 confirmed gate 零修改）。
2. superpowers 15 個 skills 收編進 `packages/skills/`，清除 `superpowers:` 殘留引用。
3. demo 與 skill 契約改走內建 server；`NOTICE.md` 雙上游 MIT 聲明。

**驗收**：見 `docs/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md` 與根 README「Phase 2.5」區塊。

---

## Phase 3：驗證 Gate（Citation + Drift + Tests）

**目標**：在完成前強制跑驗證，失敗能阻擋。

**工作項目**：
1. 實作 `sw-verify-before-finish`：
   - 呼叫測試
   - 呼叫 `swg_verify_citations`
   - 呼叫 `swg_check_drift`
   - 彙總 pass/fail 與修復建議
2. 將此 skill 接到 VERIFYING 與 FINISHING 前的 gate。
3. 實作簡單的 override 記錄機制（人類可強制通過，但必須留理由）。
4. 測試：模擬 drift 存在時無法進入 DONE。

**交付物**：
- 強制驗證流程可運作
- 失敗時有清楚訊息

**驗收**：見 Phase 3。

---

## Phase 4：Bootstrap 與自動化觸發

**目標**：減少人工提醒，讓新 session 與新請求自動進入正確流程。

**工作項目**：
1. 實作 `sw-using-superwagui` bootstrap skill。
2. 為至少一個主要 harness（建議先 pi）實作 SessionStart / extension 註冊。
3. 在「偵測到新開發請求」時，自動建議或強制進入 CLARIFYING。
4. 文件化各 harness 的安裝方式。
5. 手動或自動測試：新 session 是否載入正確規則。

**交付物**：
- 至少一個 harness 上的可安裝版本
- 安裝與驗證說明

**驗收**：見 Phase 4。

---

## Phase 5：完整流程串接與範例

**目標**：跑通一條完整的「新功能開發」快樂路徑，並留下可重複的範例。

**工作項目**：
1. 選一個小範例（例如簡易 auth 或 counter 服務）。
2. 從需求 → design → bind specs → plan → TDD 實作 → verify → finish 完整走一遍。
3. 修正流程中發現的斷點。
4. 把範例與執行紀錄放入 `examples/`。
5. 更新根 README，說明如何用 superwagui 完成一次開發。

**交付物**：
- 可重現的 end-to-end 範例
- 更新後的使用文件

**驗收**：見 Phase 5。

---

## Phase 6：Reverse 路徑與強化（已完成 2026-12-26）

**目標**：支援從既有 code 抽取 specs，並納入同一套 pipeline。

**工作項目**：
1. 整合 wagui reverse / scan 流程。
2. 定義 Reverse 完成後如何進入正式開發流程。
3. 至少一個小 codebase 的 reverse 示範。
4. 強化 coverage 報告與 dossier 匯出（若時間允許）。

**交付物**：
- Reverse 路徑文件與示範
- 與 forward 流程的銜接說明

---

## Phase 7：多 Harness 與打磨（已完成 2026-12-26）

- 支援更多 coding agent（Claude Code、Cursor 等）
- 改進 fast path 判斷
- 更好的錯誤訊息與診斷 skill
- 效能與大 repo 測試
- 社群文件與貢獻指南

## 執行規則（給 coding agent）

1. **一次只做一個 Phase**。
2. 完成當前 Phase 的驗收標準後，才能開始下一個 Phase。
3. 每個 Phase 結束時，更新根 README 的「目前進度」區塊。
4. 若發現規格有矛盾，先記錄問題並提出修改建議，而不是默默偏離規格。
5. 優先保證 gate 與狀態機的正確性，再追求更多功能。
