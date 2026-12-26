# 10. Coding Agent Instructions

本文件是給**下游 coding agent**（可能是較小的模型）的執行手冊。  
請嚴格遵守。

## 10.1 開始任何工作前

1. **完整閱讀** `docs/specs/`（或本 zip 解壓後）目錄下所有 `00`～`10` 編號的 markdown 檔案。
2. 確認你理解：
   - 最終目標是全自動化的 superpowers + wagui 整合流程
   - Spec Store 是單一真相來源
   - 強制 gate 不可隨意關閉
3. 查看目前實作進度（根 README 或進度檔），只做**下一個未完成的 Phase**。

## 10.2 工作方式

- 一次只實作一個 Phase。
- 先寫測試（或最小可驗證方式），再寫實作。
- 保持變更小而可審查。
- 每完成一個可運行的里程碑就提交（若在 git 環境中）。

## 10.3 絕對禁止

1. **禁止**跳過強制 gate 的實作（例如讓沒有 `spec_ids` 的 task 也能進入實作）。
2. **禁止**在沒有讀完規格的情況下開始大範圍重構。
3. **禁止**把核心狀態機邏輯只寫在 prompt 字串裡而不做成可測試程式碼。
4. **禁止**宣稱 Phase 完成但未對照 `09-ACCEPTANCE-CRITERIA.md`。
5. **禁止**引入與 MIT 不相容的依賴授權。

## 10.4 遇到規格不清楚或矛盾時

1. 在 `docs/specs/` 或 issue 中記錄問題。
2. 提出你認為合理的解釋與建議修改。
3. 在得到確認前，選擇**較嚴格**的解釋（偏向強制、偏向可驗證）。

## 10.5 與上游專案的關係

- superpowers：https://github.com/obra/superpowers
- wagui：https://github.com/Nowng/wagui

優先**整合與包裝**，而不是複製整份後大改。  
若必須修改上游 skill 內容，請在文件中註明差異與原因。

## 10.6 建議的第一個實作任務（Phase 0）

1. 建立 repo 骨架（pnpm workspace + TypeScript）。
2. 建立空的 `packages/orchestration`、`packages/skills`、`packages/core`。
3. 放入 LICENSE 與根 README。
4. 把本規格文件複製到 `docs/specs/`。
5. 寫下選定的整合策略（建議：以依賴/submodule 方式引用 wagui 與 superpowers skills）。
6. 對照 Phase 0 驗收清單，全部勾選後再進入 Phase 1。

## 10.7 輸出與回報格式

完成一個 Phase 時，請用以下格式回報：

```
## Phase X 完成回報

### 做了什麼
- ...

### 驗收對照
- [x] 項目1
- [x] 項目2
- ...

### 已知限制
- ...

### 下一步
- Phase X+1 的第一項工作是...
```

## 10.8 成功的最終樣貌（提醒）

當整個系統完成時，使用者應能體驗到：

1. 說出需求後，agent 自動進入釐清與設計，而不是直接寫 code。
2. Design 核准後，specs 被建立並產生 `spec_ids`。
3. Plan 的每個 task 都綁定 specs。
4. 實作走 TDD。
5. 結束前自動跑 citation + drift 檢查，失敗就擋下來。
6. 整個過程幾乎不需要使用者反覆提醒「你要用某某 skill」。

請始終以這個最終樣貌作為決策方向。
