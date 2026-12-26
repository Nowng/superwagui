# 02. Architecture

## 2.1 高層架構圖（文字版）

```
User Request
     │
     ▼
┌─────────────────────────────────────────────────────────────┐
│                    Orchestration Layer                       │
│  (superwagui core – 強制流程、觸發、gate、狀態機)              │
└────────────┬───────────────────────────────┬────────────────┘
             │                               │
             ▼                               ▼
┌────────────────────────┐       ┌────────────────────────────┐
│   Process Skills       │       │   Spec & Verification      │
│   (from superpowers)   │       │   (from wagui)             │
│                        │       │                            │
│ - brainstorming        │       │ - Spec Store (SQLite+MD)   │
│ - writing-plans        │       │ - tree-sitter extraction   │
│ - TDD                  │       │ - citation verification    │
│ - subagent-driven-dev  │       │ - drift detection          │
│ - code-review          │       │ - coverage                 │
│ - git-worktrees        │       │ - MCP tools (swg_*)         │
│ - finishing-branch     │       │ - review queue             │
└────────────────────────┘       └────────────────────────────┘
             │                               │
             └───────────────┬───────────────┘
                             ▼
                    Coding Agent Runtime
                 (Claude Code / pi / etc.)
```

## 2.2 三大元件責任邊界

### A. Orchestration Layer（新寫的核心）
**責任**：
- 定義並強制執行整體 pipeline 狀態機。
- 決定「現在應該跑哪個 skill / 哪個 MCP tool」。
- 在關鍵節點設置 gate（未通過不得進入下一階段）。
- 維護 session 層級的開發狀態（目前階段、已核准 design、目前 plan、關聯的 spec ids）。
- 提供統一的診斷與錯誤回報。

**不負責**：
- 實際解析原始碼（交給 wagui）。
- 撰寫具體的 TDD 或 review 提示詞細節（複用 superpowers）。

### B. Process Skills（主要來自 superpowers）
**責任**：
- 釐清需求（brainstorming）
- 產生可執行的 plan
- 強制 TDD
- 子代理執行與審查
- git worktree 管理
- branch 結束流程

**整合方式**：
- 盡量以「包裝 + 觸發條件強化」的方式使用，而不是大幅改寫原 skill 內容。
- 在 skill 開始/結束時插入與 Spec Store 的互動點。

### C. Spec & Verification Layer（主要來自 wagui）
**責任**：
- Spec 的儲存、查詢、生命週期管理
- 從 code 抽取 facts 與產生 citation
- 驗證 citation 與偵測 drift
- 提供 MCP tools 給 agent 呼叫
- Review queue 與審計

**整合方式**：
- Spec Store 被提升為整個流程的權威資料源。
- 所有重要 task 都必須能指回 Spec Store 中的 node id。

## 2.3 資料流（核心路徑）

### 路徑 1：新功能開發（Forward SDD）

1. User 提出需求
2. Orchestration 觸發 brainstorming
3. 產出 Design Document（人類核准）
4. Orchestration 呼叫 wagui 相關能力，把 Design 轉成 / 連結到 Spec Store 節點
5. writing-plans 產生 tasks，每個 task 必須帶 `spec_ids[]`
6. 進入實作：TDD + 必要時 reverse/implement skill
7. 實作中或實作後跑 citation verify / drift check
8. code review
9. finishing branch 前再次強制 drift + coverage 檢查
10. 通過後才允許 merge / 完成

### 路徑 2：既有程式碼 Reverse（Reverse SDD）

1. 指定 codebase / 模組
2. 使用 wagui 的 scan / reverse 能力抽取 facts 與 specs
3. 進入 review queue（人工或自動確認）
4. 確認後的 specs 成為後續開發的基礎
5. 之後的修改都走路徑 1 的強制流程

## 2.4 狀態機（Pipeline States）

建議的主要狀態（Orchestration 必須維護）：

```
IDLE
  → CLARIFYING          (brainstorming)
  → DESIGN_REVIEW       (等待人類核准 design)
  → SPEC_BINDING        (把 design 綁定/寫入 Spec Store)
  → PLANNING            (writing-plans)
  → READY_TO_IMPLEMENT  (plan 已核准，且 tasks 都有 spec_ids)
  → IMPLEMENTING        (TDD + subagent)
  → VERIFYING           (citation / drift / tests)
  → REVIEWING           (code review)
  → FINISHING           (finishing-a-development-branch)
  → DONE
```

任何試圖從錯誤狀態跳到下一狀態的行為，Orchestration 都應拒絕並提示正確下一步。

## 2.5 與現有專案的關係

- **superpowers**：作為 Process Skills 的主要來源。以 vendoring 方式引入（Phase 2.5 決策，見 07 §7.2）：15 個 skills 複製進 `packages/skills/`，再由整合層加觸發與 gate。
- **wagui**：作為 Spec Store、MCP tools、extraction、drift 的主要來源。同樣 vendoring：core → `packages/spec-core/`、mcp → `packages/spec-mcp/`（工具改名 `wg_*` → `swg_*`）。
- **superwagui**：是新的 orchestration + 整合 + 強化自動化的專案，不是單純的 fork。

## 2.6 技術選型建議（初期）

- 語言：TypeScript（與 wagui 一致，方便整合 MCP 與 packages）
- 套件管理：pnpm workspace（沿用 wagui 風格）
- Spec 儲存：沿用 wagui 的 SQLite + Markdown
- Agent 整合優先順序：
  1. pi（wagui 原本就支援）
  2. Claude Code（superpowers 生態最強）
- 技能格式：同時支援 superpowers 風格的 SKILL.md 與 pi skills

## 2.7 關鍵設計決策（必須遵守）

1. Spec Store 不是可選外掛，而是 pipeline 的必要元件。
2. 沒有 `spec_ids` 的 task 不得進入 IMPLEMENTING 狀態。
3. Drift 檢查失敗時，預設阻擋 FINISHING，除非人類明確 override 並留下記錄。
4. Orchestration 層要能回答「現在在哪個狀態、為什麼不能進入下一階段」。
