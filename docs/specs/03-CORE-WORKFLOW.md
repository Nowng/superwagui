# 03. Core Workflow（強制開發 Pipeline）

本文件定義 superwagui 的**唯一正式開發流程**。  
Coding agent 與 Orchestration 層都必須遵守此流程，不得自行簡化或跳過強制節點。

## 3.1 流程總覽

```
User Request
    │
    ▼
[1] CLARIFYING          ← brainstorming skill（強制）
    │
    ▼
[2] DESIGN_REVIEW       ← 人類核准 Design Doc
    │
    ▼
[3] SPEC_BINDING        ← 寫入 / 連結 Spec Store（強制）
    │
    ▼
[4] PLANNING            ← writing-plans skill（強制）
    │                     每個 task 必須有 spec_ids
    ▼
[5] READY_TO_IMPLEMENT  ← plan 核准 + 所有 task 都有 verified spec
    │
    ▼
[6] IMPLEMENTING        ← TDD + subagent-driven-development
    │                     實作中可呼叫 wg-implement / reverse 相關能力
    ▼
[7] VERIFYING           ← tests + citation verify + drift check（強制）
    │
    ▼
[8] REVIEWING           ← requesting-code-review
    │
    ▼
[9] FINISHING           ← finishing-a-development-branch
    │                     再次強制 drift / coverage 檢查
    ▼
[10] DONE
```

## 3.2 各階段詳細規格

### Stage 1: CLARIFYING

**觸發條件**：
- 使用者提出任何「要做新功能 / 改行為 / 重構有行為影響」的請求。
- 或 Orchestration 判斷目前沒有已核准的 Design。

**必須執行**：
- 使用 brainstorming skill（或 superwagui 包裝後的版本）。
- 產出簡短或完整的 Design Document（依變更規模）。
- 把理解回放給使用者確認。

**禁止**：
- 直接開始寫 production code。
- 直接進入 PLANNING 而沒有 Design。

**完成條件**：
- 有一份 Design Document。
- 使用者明確表示核准（或小變更的快速確認）。

**輸出**：
- `design.md`（或同等內容）
- 進入 DESIGN_REVIEW → 核准後進入 SPEC_BINDING

---

### Stage 2: DESIGN_REVIEW

**責任**：人類（或被授權的審核者）

**完成條件**：
- Design 被明確核准。

**若被拒絕**：
- 回到 CLARIFYING，根據反饋修改。

---

### Stage 3: SPEC_BINDING（關鍵整合點）

**目的**：把 Design 轉成 Spec Store 中可追蹤、可驗證的節點。

**必須執行的動作**：
1. 開啟或建立對應的 Spec Store。
2. 為 Design 中的主要行為 / 元件建立或更新 Spec 節點。
3. 盡可能補上 citation（若是新功能可先標記為 `proposed`，後續實作時補齊）。
4. 記錄 design → spec 的連結關係。

**建議呼叫的能力**：
- `swg_store_open`
- `swg_spec_upsert`
- `swg_spec_link`
- 必要時 `swg_scan`（若有既有 code 可參考）

**完成條件**：
- Spec Store 中存在與本次 Design 對應的 spec 節點，且有穩定的 `spec_id` 列表可供後續 task 引用。

**輸出**：
- `spec_ids[]`（本次變更相關的規格 ID 列表）
- 進入 PLANNING

---

### Stage 4: PLANNING

**必須執行**：
- writing-plans skill。
- 把工作拆成小 task。
- **每一個 task 都必須包含 `spec_ids` 欄位**（至少一個）。

**Task 資料結構要求**（最低限度）：

```yaml
task_id: "T001"
title: "實作 XXX 行為"
files:
  - "src/foo.ts"
spec_ids:
  - "module.behavior.xxx"
verification:
  - "單元測試通過"
  - "相關 citation 仍有效"
```

**禁止**：
- 產生沒有 `spec_ids` 的 task。
- 產生過大、無法單次驗證的 task。

**完成條件**：
- Plan 被人類（或規則）核准。
- 所有 task 都有有效的 `spec_ids`。
- 進入 READY_TO_IMPLEMENT。

---

### Stage 5: READY_TO_IMPLEMENT

**檢查清單（Gate）**：
- [ ] Design 已核准
- [ ] Spec 節點已建立/綁定
- [ ] Plan 已核准
- [ ] 每個 task 都有 `spec_ids`
- [ ] （建議）已建立 git worktree / 新分支

全部通過後才允許進入 IMPLEMENTING。

---

### Stage 6: IMPLEMENTING

**必須遵守**：
- 使用 test-driven-development skill（RED → GREEN → REFACTOR）。
- 優先使用 subagent-driven-development 或 executing-plans。
- 實作時應參考對應 spec 的內容與 citation。

**允許使用的 wagui 能力**：
- `swg_spec_get` / `swg_spec_query` 查規格
- `wg-implement` 相關 skill（若已整合）
- 必要時 reverse 能力來對齊既有行為

**過程中建議的檢查**：
- 寫完一個 task 後，可選擇性跑相關 citation 驗證。
- 重大變更後可提前跑 drift check。

**完成條件**：
- Plan 中所有 task 完成。
- 測試通過。
- 進入 VERIFYING。

---

### Stage 7: VERIFYING（強制）

**必須執行**：
1. 跑完整測試套件（或本變更相關的測試）。
2. 對相關 specs 執行 citation verification。
3. 執行 drift detection。
4. （建議）執行 coverage 檢查，確認重要 facts 都有被 spec 覆蓋。

**失敗處理**：
- 若 citation 失效或 drift 存在 → 不得進入 FINISHING。
- 必須先修復 code 或更新 spec（並留下審計記錄），或由人類明確 override。

**完成條件**：
- 測試通過。
- citation 與 drift 檢查通過（或已記錄的合法 override）。
- 進入 REVIEWING。

---

### Stage 8: REVIEWING

**必須執行**：
- requesting-code-review skill（對照 plan 與 specs）。

**完成條件**：
- Critical 問題已解決或被明確接受。
- 進入 FINISHING。

---

### Stage 9: FINISHING

**必須執行**：
- finishing-a-development-branch skill。
- **再次**執行 drift detection（與必要的 citation 檢查）。
- 確認測試仍然通過。

**Gate**：
- 若最終 drift check 失敗 → 阻擋完成，回到 VERIFYING 或 IMPLEMENTING。

**完成條件**：
- 選擇 merge / 開 PR / 保留分支等動作完成。
- 狀態進入 DONE。

---

### Stage 10: DONE

- 記錄本次變更的 spec_ids、plan、最終 drift 結果。
- Session 可回到 IDLE，等待下一個請求。

## 3.3 小變更快速通道（Fast Path）

對於「非常小、行為影響極低」的變更（例如錯字、註解、明顯的單點 bugfix），允許縮短流程：

1. 簡短確認意圖（可合併在 CLARIFYING）
2. 快速綁定或引用既有 spec（若完全無行為變更，可標記為 `no-spec-needed` 並說明理由）
3. 直接 TDD 實作
4. 仍必須跑最終測試與（若有相關 spec）drift/citation 檢查

**判斷標準必須嚴格**，避免被濫用成跳過流程的藉口。Orchestration 應記錄使用了 fast path 的理由。

## 3.4 錯誤與回退規則

- 任何階段失敗，應回到最近的合理前一狀態，而不是直接跳到 DONE。
- 人類可以強制 override 某些 gate，但必須寫入審計記錄（誰、何時、為什麼）。
- Agent 不得自行宣布「這次可以不用跑 drift」。

## 3.5 給 coding agent 的硬性約束

1. 看到使用者新請求時，先判斷目前 pipeline 狀態，再決定下一步。
2. 沒有通過 SPEC_BINDING 與 PLANNING 的 gate，禁止大規模寫 production code。
3. 實作時必須能指出「我現在做的這個 task 對應哪些 spec_ids」。
4. 結束前必須主動執行 VERIFYING 與 FINISHING 的強制檢查。
