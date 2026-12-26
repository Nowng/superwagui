# 06. Automation and Hooks

## 6.1 目標

把「需要人工提醒 agent 才會用 skill」的比例降到最低。  
關鍵手段是：**SessionStart 注入 + 狀態機 gate + 強制 skill 包裝器**。

## 6.2 自動化層級

| 層級 | 說明 | 目標 |
|------|------|------|
| L0 手動 | 使用者明確叫 agent 去跑某個 skill | 現狀（要減少） |
| L1 提示 | Bootstrap 告訴 agent「你應該檢查 skill」 | superpowers 已有的程度 |
| L2 強制觸發 | Orchestration 在特定狀態轉換時直接要求執行特定 skill/tool | superwagui 核心目標 |
| L3 背景檢查 | 在結束前自動跑 verify/drift，失敗就阻擋 | 必須達成 |

superwagui 的最低成功線是穩定達到 **L2 + L3**。

## 6.3 SessionStart / Bootstrap 行為

每次新 session（或 compaction 後，若 harness 支援）應執行：

1. 載入 `sw-using-superwagui`。
2. 宣告：
   - 本 session 使用 superwagui 強制流程。
   - 關鍵節點會檢查 pipeline 狀態。
   - 沒有 spec 關聯的實作任務不被允許進入正式實作。
3. 嘗試偵測專案中是否已有 Spec Store；若有則準備開啟。
4. 若有未完成的 pipeline 狀態（例如上次停在 PLANNING），應恢復並提示。

Bootstrap 文字應簡短、可執行，避免過長導致模型忽略。

## 6.4 強制 Gate 清單

Orchestration 必須實作以下 gate（未通過則阻擋）：

| Gate 名稱 | 檢查內容 | 失敗時行為 |
|-----------|----------|------------|
| `has_approved_design` | 存在已核准 Design | 回到 CLARIFYING |
| `specs_bound` | 已產出有效 `spec_ids[]` | 停留在 SPEC_BINDING |
| `plan_has_spec_ids` | 每個 task 都有非空 spec_ids | 要求修正 plan |
| `tests_pass` | 測試通過 | 停留在 VERIFYING |
| `citations_ok` | 相關 citation 驗證通過（或合法 override） | 停留在 VERIFYING |
| `no_blocking_drift` | drift 檢查無阻擋項目（或合法 override） | 停留在 VERIFYING / FINISHING |
| `review_done` | code review 已處理 critical 問題 | 停留在 REVIEWING |

## 6.5 建議的 Hook 點（依 harness 能力實作）

### 通用概念 Hook

- `on_session_start`
- `on_user_message`（判斷是否為新開發請求）
- `before_write_production_code`（若可攔截）
- `before_claim_completion`
- `before_finish_branch`

### 在支援的 harness 上的對應

- **Claude Code 等有 SessionStart hook 的**：用 hook 注入 bootstrap 與強制規則。
- **pi**：使用 extension + skills 註冊 + MCP server 註冊。
- 若某 harness 無法做強 hook，則用 skill 描述 + Orchestration 狀態機盡可能模擬強制行為，並在文件中標明限制。

## 6.6 自動化觸發場景

### 場景 A：使用者說「幫我做登入功能」

1. `on_user_message` → 判斷為新開發請求
2. 強制進入 CLARIFYING（brainstorming）
3. Design 核准後自動進入 SPEC_BINDING
4. 自動要求 writing-plans（帶 spec_ids）
5. 進入實作後，結束前自動跑 `sw-verify-before-finish`

### 場景 B：使用者說「修這個 bug」

1. 判斷影響範圍
2. 若為小變更 → 可走 fast path，但仍記錄理由，並在結束前跑必要驗證
3. 若有行為變更 → 走完整或簡化後的正式流程

### 場景 C：使用者說「把這個模組的規格抽取出來」

1. 進入 Reverse 路徑
2. 強制使用 scan / reverse 相關能力
3. 進入 review queue
4. 確認後的 specs 成為後續開發基礎

## 6.7 失敗時的自動化行為

當 gate 失敗時，系統應：

1. 清楚說明「目前卡在哪個 gate、為什麼」。
2. 給出 1–3 個可執行的下一步（例如「請更新 spec X」或「請補測試」）。
3. 不允許 agent 用含糊的「大概沒問題」來宣稱完成。

## 6.8 可觀測性

為了讓小模型 agent 與人類都能理解現況，必須提供：

- `sw-pipeline-status`：目前狀態、已通過 gate、未通過原因、關聯 spec_ids
- 簡單的 session 日誌或狀態檔（可選，但強烈建議）

## 6.9 實作優先順序

1. 先做出可運作的狀態機 + 主要 gate（即使觸發還偏提示性）。
2. 再加強 SessionStart bootstrap。
3. 再實作 `sw-verify-before-finish` 並接到 FINISHING 前面。
4. 最後依各 harness 能力補上更強的 hook。

## 6.10 成功指標（自動化相關）

- 在標準新功能請求下，agent **不需要**被人工提醒就會先做 brainstorming。
- 在準備完成時，agent **不需要**被人工提醒就會跑 drift / citation 檢查。
- 當 drift 存在時，agent 無法成功宣稱「已完成並可 merge」。
