# 05. Spec Store Integration

## 5.1 定位

Spec Store 是 superwagui 的**單一真相來源**。  
所有設計決策、實作任務、驗證結果最終都應能追溯到 Store 中的節點。

## 5.2 資料模型（沿用並擴充 wagui）

### 核心概念

- **Spec Node**：一個可識別的規格單位（功能、行為、模組契約、重要不變量等）。
- **Citation**：Spec 對原始碼的引用（檔案、範圍、內容 digest）。
- **Digest**：內容的 SHA256（或同等）雜湊，用來偵測變更。
- **Lifecycle State**：規格目前的狀態。
- **Edge / Link**：Spec 之間或 Spec 與 Design/Plan 的關係。
- **Audit Event**：所有重要操作的日誌。

### 建議的 Lifecycle States

```
proposed       → 剛從 design 建立，尚未有可靠 citation
under_review   → 進入審查
confirmed      → 已確認，可作為實作依據
implemented    → 已有對應實作且 citation 有效
drifted        → 偵測到與 code 不一致
deprecated     → 不再適用
rejected       → 審查未通過
```

狀態轉換必須留下審計記錄。

### Task 與 Spec 的關係

每個 implementation task **必須**持有：

```json
{
  "task_id": "T001",
  "spec_ids": ["auth.login.success", "auth.login.lockout"],
  "files": ["src/auth/login.ts"],
  "verification": ["unit tests pass", "citations valid"]
}
```

沒有 `spec_ids` 的 task 視為不合法。

## 5.3 與 Pipeline 的綁定規則

| Pipeline 階段 | Spec Store 動作 |
|---------------|-----------------|
| CLARIFYING / DESIGN_REVIEW | 可先起草 proposed specs（可選） |
| SPEC_BINDING | **必須**建立或更新 spec 節點，產出 `spec_ids[]` |
| PLANNING | 每個 task 綁定 `spec_ids` |
| IMPLEMENTING | 實作時查詢 spec；完成後可更新狀態為 implemented |
| VERIFYING | **必須**跑 citation verify + drift check |
| FINISHING | **必須**再次確認無未處理的 drift |
| Reverse 路徑 | scan → 產生 specs → review → confirmed |

## 5.4 必要 MCP / 能力使用時機

> 工具名以 wagui 原名 `wg_*` 書寫；superwagui 中的等價工具為 `swg_*`
> （改名註記見 §5.9）。

- **SPEC_BINDING**：
  - `wg_store_open`
  - `wg_spec_upsert`
  - `wg_spec_link`（連結 design 或相關 specs）
  - 必要時 `wg_scan`

- **IMPLEMENTING**：
  - `wg_spec_get` / `wg_spec_query`
  - 可選 `wg-implement` 流程

- **VERIFYING / FINISHING**：
  - `wg_verify_citations`（強制）
  - `wg_check_drift`（強制）
  - `wg_coverage`（建議）

- **Reverse**：
  - `wg_scan`
  - `wg_reverse_report`
  - review 相關 tools

## 5.5 Citation 與 Drift 政策

### Citation

- 新功能在 SPEC_BINDING 階段可以先沒有完整 citation（狀態 `proposed`）。
- 進入 IMPLEMENTING 之後，應盡快補上 citation。
- VERIFYING 時，與本次變更相關的 confirmed/implemented specs 應盡可能通過 citation 驗證。

### Drift

- Drift 檢查失敗時，預設行為是**阻擋完成**。
- 允許的處理方式：
  1. 修改 code 讓它重新符合 spec。
  2. 更新 spec（並走適當的 review / transition）。
  3. 人類明確 override，並寫入審計（必須包含理由）。

- Agent **不得**在沒有記錄的情況下忽略 drift。

## 5.6 Design Document 與 Spec 的映射建議

Design 中的每個主要行為或元件，應對應至少一個 Spec Node。

範例映射：

| Design 段落 | Spec Node 建議 |
|-------------|----------------|
| 「使用者登入成功後應建立 session」 | `auth.login.success` |
| 「連續失敗 N 次應鎖定」 | `auth.login.lockout` |
| 「API 回應格式」 | `api.response.envelope` |

命名建議使用穩定、可讀的 id（點分隔或斜線分隔皆可，但專案內需一致）。

## 5.7 審計要求

以下事件必須寫入 audit trail：

- Spec 建立 / 更新 / 狀態轉換
- Review 決定（confirm / reject）
- Drift 被偵測
- Drift 被修復或被 override
- Task 與 spec_ids 的綁定
- 最終 VERIFYING / FINISHING 的檢查結果

## 5.8 實作注意事項

### 5.8.0 實作註記（2026-12-26 核准，approach C — 以 wagui 原始碼為準）

> 本节為規格補充，與上文衝突時以本节為準。上游 reference：
> `repo/wagui/packages/core/src/store/state-machine.ts`、`repo/wagui/packages/core/src/models/spec.ts`。

1. **生命週期以 wagui 實際狀態機為準**：`generated / under_review / confirmed /
   superseded / deleted / unknown`。本文 5.2 的 `proposed / implemented /
   drifted / deprecated / rejected` **不寫進 Spec Store**；drift 永遠是報告
   （`wg_check_drift`），不是狀態。「開發過程視角」的成熟度
   （`bound_from_design → cited_in_code → verified`）由 orchestration 層自行追蹤。
2. **不修改 wagui core 的 state machine 與 confirmed gate**（iron rule）。
3. **Forward path 規則**（design 先行、code 後補）：
   - SPEC_BINDING：spec 以 wagui 合法初始狀態（`generated` 或 `under_review`）進
     store；sources 可為空或指向 design doc（若 wagui 允許非 code 來源）；此階段
     不要求通過 confirm gate。產出 `spec_ids[]`。
   - PLANNING：task 必須（且可以）引用尚未 `confirmed` 的 spec_ids；
     `plan_has_spec_ids` gate 只要求 spec id **存在於 store**。
   - IMPLEMENTING 之後：code 存在後補上真正的 code citation（path + 行範圍 +
     digest），再經 wagui API transition 到 `confirmed`；orchestration 同步更新
     開發視角成熟度。
   - VERIFYING / FINISHING：強制 `wg_verify_citations` + `wg_check_drift`；本次
     變更宣稱已實作的 specs 若無法 `confirmed` 或 drift 有問題 → 阻擋 DONE；
     override 必須寫入審計（誰、何時、為什麼）。
4. **雙軌 enforcement**：硬軌＝orchestration/MCP API 在非法轉換或未過 gate 時
   直接 return error、不產生副作用；軟軌＝skill 與 SessionStart bootstrap 提示。
   不得假設能物理阻擋 agent 寫 code；阻擋點在「完成宣告與狀態推進必經的 API」。
5. 完整設計見 `docs/superpowers/specs/2026-12-26-superwagui-design.md`。


1. 不要重新發明一套與 wagui 不相容的 store 格式；優先相容現有 SQLite + Markdown 結構。
2. Orchestration 應把 `spec_ids[]` 當成一等公民資料，在 plan、task、驗證報告中傳遞。
3. 提供 `sw-pipeline-status` 時，應能回報目前關聯的 spec 狀態摘要。
4. 對於「完全無行為變更」的變更，允許標記 `no-spec-needed`，但必須寫明理由，且不得濫用。

## 5.9 Phase 2.5 修正註記（2026-12-26）

策略由「依賴外部 wagui MCP（Approach C 原案）」修正為 **vendor + 內建 MCP server**：

1. **動機**：wagui 未發布 npm（`@wagui/core`、`@wagui/mcp` 皆 `private: true`），
   依賴式不可行；且產品定位是「使用者只安裝一套 superwagui，不再安裝
   superpowers 與 wagui」。
2. **做法**：wagui core → `packages/spec-core/`；wagui mcp → `packages/spec-mcp/`，
   16 個工具改名 `wg_*` → `swg_*`（避免命名衝突），handler 邏輯、狀態機與
   `confirmed` citation-verified gate **零修改**（本文件 5.8 的 iron rules 全部保留，
   上文提到的 `wg_verify_citations` / `wg_check_drift` 等在 superwagui 中的等價工具
   為 `swg_verify_citations` / `swg_check_drift`）。
3. **授權**：MIT vendor 合法；聲明見根 `NOTICE.md`。
4. 執行計畫：`docs/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`。
