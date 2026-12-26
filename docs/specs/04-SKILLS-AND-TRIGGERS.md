# 04. Skills and Triggers

## 4.1 設計原則

1. **最大化複用**：優先使用 superpowers 與 wagui 既有 skills / tools。
2. **強化觸發**：用 Orchestration + hooks 讓關鍵 skill 變成「必須執行」而不是「建議執行」。
3. **明確 hand-off**：skill 之間用明確的輸入/輸出契約銜接（特別是 design → spec_ids → plan → tasks）。

## 4.2 技能分類

### A. 流程技能（主要來自 superpowers）

| Skill | 來源 | 在 superwagui 中的角色 | 強制程度 |
|-------|------|------------------------|----------|
| brainstorming | superpowers | Stage 1 釐清需求與產出 Design | 強制（新功能/行為變更） |
| writing-plans | superpowers | Stage 4 產生帶 spec_ids 的 tasks | 強制 |
| test-driven-development | superpowers | Stage 6 實作紀律 | 強制 |
| subagent-driven-development | superpowers | Stage 6 執行方式之一 | 強烈建議 |
| executing-plans | superpowers | Stage 6 另一種執行方式 | 可選 |
| using-git-worktrees | superpowers | 進入實作前隔離工作區 | 強烈建議 |
| requesting-code-review | superpowers | Stage 8 | 強制 |
| receiving-code-review | superpowers | 處理 review 結果 | 建議 |
| finishing-a-development-branch | superpowers | Stage 9 | 強制 |
| systematic-debugging | superpowers | 除錯時使用 | 按需 |
| verification-before-completion | superpowers | 完成前驗證 | 建議與 VERIFYING 整合 |
| diagnosing-superpowers | superpowers | 診斷流程問題 | 按需 |
| using-superpowers | superpowers | 啟動時載入 | 強制（SessionStart） |

### B. 規格技能 / 工具（主要來自 wagui；Phase 2.5 起由 superwagui 內建，工具名 `wg_*` → `swg_*`）

> Phase 2.5 修正：wagui 未發布 npm 且使用者只安裝一套 superwagui，故 wagui core/mcp
> 已 vendor 進 `packages/spec-core`、`packages/spec-mcp`；下表 `wg_*` MCP 工具在
> superwagui 中的等價名稱為 `swg_*`（如 `swg_store_open`、`swg_spec_upsert`、
> `swg_verify_citations`），語意與 gate 行為完全相同。

| 能力 | 類型 | 在 superwagui 中的角色 | 強制程度 |
|------|------|------------------------|----------|
| wg-spec / 相關 skill | skill | 規格相關操作入口 | 整合後強制在 SPEC_BINDING 使用 |
| wg-spike | skill | 探索性工作 | 按需 |
| wg-implement | skill | 依規格實作 | Stage 6 建議 |
| wg-reverse / wg-reverse-run | skill | 從 code 抽取規格 | Reverse 路徑強制 |
| wg_store_open | MCP | 開啟 Spec Store | 強制（需要 store 時） |
| wg_spec_get / query / search / upsert / transition / link / note | MCP | Spec CRUD 與生命週期 | 依階段 |
| wg_review_queue / wg_review_submit | MCP | 規格審查 | Reverse 或人工審查時 |
| wg_verify_citations | MCP | 引用驗證 | VERIFYING / FINISHING 強制 |
| wg_check_drift | MCP | 漂移偵測 | VERIFYING / FINISHING 強制 |
| wg_coverage | MCP | 覆蓋率 | 建議 |
| wg_scan | MCP | 掃描 facts | Reverse 或綁定時 |
| wg_reverse_report | MCP | 報告 | 按需 |
| wg_export_dossier | MCP | 匯出 | 按需 |

### C. 新增 / 包裝技能（superwagui 需要實作）

這些是整合層必須提供的新技能或包裝器：

| 新 Skill 名稱（建議） | 職責 |
|-----------------------|------|
| `sw-using-superwagui` | Session 開始時載入，宣告目前使用 superwagui 流程，並注入強制檢查規則 |
| `sw-bind-design-to-specs` | 把已核准的 Design 轉成 / 連結 Spec Store 節點，輸出 `spec_ids[]` |
| `sw-plan-with-specs` | 包裝 writing-plans，強制每個 task 帶 `spec_ids`，並在產出後驗證 |
| `sw-verify-before-finish` | 統一執行 tests + citation verify + drift check，作為 VERIFYING / FINISHING 的 gate |
| `sw-pipeline-status` | 回報目前 pipeline 狀態、已通過的 gate、阻擋原因 |
| `sw-fast-path` | 處理被允許的小變更快速通道，並強制記錄理由 |
| `sw-reverse` | 對既有 codebase 執行逆向工程：scan → mine → seed → review，把現況代碼變成受管 spec |

## 4.3 觸發規則（Triggers）

### SessionStart / 啟動時

**必須**：
1. 載入 `sw-using-superwagui`（或同等 bootstrap）。
2. 載入 superpowers 的 `using-superpowers` 精神（檢查相關 skill）。
3. 若偵測到專案中有 Spec Store，自動 `wg_store_open` 或提示開啟。

### 使用者提出新開發請求時

**必須**：
1. 呼叫 `sw-pipeline-status`（或內部等價邏輯）判斷目前狀態。
2. 若狀態為 IDLE 或無有效 Design → 強制進入 brainstorming。
3. 禁止直接開始寫大量 production code。

### Design 被核准後

**必須**：
1. 觸發 `sw-bind-design-to-specs`。
2. 成功取得 `spec_ids[]` 後才能進入 writing-plans。

### Plan 產生後

**必須**：
1. 檢查每個 task 是否都有非空的 `spec_ids`。
2. 若有缺失 → 拒絕進入 READY_TO_IMPLEMENT，要求修正 plan。

### 進入實作時

**必須**：
1. （強烈建議）使用 using-git-worktrees。
2. 啟用 test-driven-development。
3. 每個 task 開始時，agent 應能說出對應的 spec_ids。

### 準備結束 / merge 前

**必須**：
1. 執行 `sw-verify-before-finish`。
2. 只有通過（或合法 override）才能呼叫 finishing-a-development-branch 的最終完成動作。

## 4.4 強制性等級定義

- **強制**：未執行則 Orchestration 應阻擋進入下一階段，並明確告知原因。
- **強烈建議**：預設執行；若跳過必須留下理由。
- **建議**：鼓勵使用，但不阻擋主流程。
- **按需**：依情境使用。

## 4.5 Skill 輸入輸出契約（關鍵幾個）

### sw-bind-design-to-specs

**輸入**：
- 已核准的 Design Document 內容或路徑
- Spec Store root（可選，有預設）

**輸出**：
- `spec_ids: string[]`
- 每個 spec 的簡短摘要與狀態
- 若失敗：明確錯誤與建議修復方式

### sw-plan-with-specs

**輸入**：
- Design
- `spec_ids[]`

**輸出**：
- Plan（tasks 陣列）
- 每個 task 都包含 `spec_ids`
- 驗證報告（是否所有 task 都有合法 spec_ids）

### sw-verify-before-finish

**輸入**：
- 目前分支 / worktree
- 相關 `spec_ids[]`（或從 store 推導）

**輸出**：
- tests 結果
- citation verification 結果
- drift 結果
- 總體 pass / fail
- 若 fail：可行動的修復清單

### sw-reverse

**輸入**：
- 目標 codebase 路徑（scan root）
- Spec Store root（或有預設位置）
- candidate JSON（或由 mining 產出的 EARS candidates）

**輸出**：
- seed 進 store 的 spec（citations 驗證通過 → `under_review`；失敗 → `unknown`）
- review queue 處理結果（confirm / reject，含 reviewer 身分）
- coverage / dossier 報告（選擇性）

**失敗行為**：
- 非法 candidates：exit 1 並列出錯誤，不寫入 store
- citation 驗證失敗的 candidate：seed 為 `unknown`，不得直接 confirm（需先 rework）

## 4.6 給實作的指示

1. 先實作 Orchestration 能識別的 pipeline 狀態與 gate。
2. 再實作 `sw-using-superwagui`、`sw-bind-design-to-specs`、`sw-plan-with-specs`、`sw-verify-before-finish`、`sw-pipeline-status`。
3. 把 superpowers 與 wagui 的既有 skill/tool 接上這些包裝器。
4. 所有強制觸發點都要有測試或至少可重現的驗證方式。
