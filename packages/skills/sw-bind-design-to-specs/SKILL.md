---
name: sw-bind-design-to-specs
description: 從已核准的 Design 文件建立 spec 節點並產出 spec_ids[]。Use when the pipeline enters SPEC_BINDING, or when the user asks to bind a design into the wagui spec store.
---

# sw-bind-design-to-specs

把已核准的 Design 內容映射成 wagui spec 節點，透過 MCP `swg_*` tools 寫入 Spec Store，
並產出後續 PLANNING 階段要用的 `spec_ids[]`。

enforcement 採雙軌（docs/specs/05 §5.8.0.4）：**硬軌**是 CLI 驗證與 MCP store 的
程式碼層拒絕；**軟軌**是本 skill 與 bootstrap 的規則提醒。pi 無法在 agent 寫字時
物理阻擋，所以「完成宣告」必須經過會拒絕的檢查。

## When to trigger
- Pipeline 進入 `SPEC_BINDING`（`has_approved_design` gate 已過）。
- 用戶要求把 design 文件綁進 spec store。
- `sw-plan-with-specs` 需要 `spec_ids[]` 但尚未產出。

## Inputs
- 已核准的 Design Document（內容或路徑）。
- Spec Store root（選填；預設 `<project>/.superwagui/specs`）。

## How to run

1. **對應 drafts**：讀 Design，每個主要行為／組件對應至少一個 spec draft
   （映射建議見 docs/specs/05 §5.6）。spec id 用點分隔的穩定命名，例如
   `auth.login.session-created`；格式必須符合 `/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/`
   （全小寫，開頭為字母或數字連字號區段）。
2. **硬軌驗證（不得跳過）**：把所有 drafts 寫成一個 JSON array 檔（例如
   `/tmp/sw-drafts.json`），每個元素含 `id`、`title`，可选 `type`/`nature`/
   `origin`/`confidence`/`ears`/`body`，然後跑：
   ```bash
   npx tsx packages/orchestration/src/cli.ts validate-specs /tmp/sw-drafts.json
   ```
   exit 0 才可繼續；exit 1 必須先修復錯誤（逐行印出），**不得繼續**。
   注意：bind 階段 status 只能 `generated` 或 `under_review`；`confirmed` 會被
   拒绝——它只能在實作完成、補上真正的 code citation 後由 store transition 達成
   （forward path 規則，docs/specs/05 §5.8.0.3）。
3. **寫入 store（MCP）**：驗證通過後：
   - `swg_store_open`（root = Spec Store root）。
   - 對每個 draft `swg_spec_upsert`：`node` 用 CLI 輸出對應的 NormalizedSpec 形狀
     （`id`/`title`/`type`/`nature`/`origin`/`confidence`/`status`/`sources: []`/
     `edges: []`/`review: []`），`body` 放 EARS 敘述，`note` 標記來源 design。
   - 相關 spec 之間用 `swg_spec_link` 建立 typed edges（type 必须是 `satisfies`、`tested_by`、`supersedes`、`derives_from`、`related_to` 之一；spec 之间常用 `satisfies`）。
4. **回讀確認**：`swg_spec_query` 確認所有 ids 都存在於 store。

## Outputs
- `spec_ids: string[]`（本次建立／更新的所有 spec id）。
- 每個 spec 的一行摘要：`id`、`title`、`status`。
- Spec Store root 路徑。

## Failure behavior
- `validate-specs` 失敗（exit 1）：列出全部錯誤與修復建議（id 格式、status、
  confidence、重複 id），修復後重跑，直到 exit 0。
- MCP 失敗（store 未開啟、upsert 被 store 拒絕、query 找不到 id）：原樣回報
  錯誤訊息，不得靜默跳過或假装成功。
- Design 內容不足以對應出任何 spec：回報「design 无可綁定行為」，不要產生空
  `spec_ids[]` 假裝完成。

## Hand-off
`spec_ids[]` 交给 `sw-plan-with-specs`；gate 語意見
`docs/specs/06-GATES-AND-ENFORCEMENT.md`；store 生命週期見 `docs/specs/05-SPEC-STORE-INTEGRATION.md`。