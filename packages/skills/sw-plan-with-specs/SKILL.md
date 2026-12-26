---
name: sw-plan-with-specs
description: 以 superpowers:writing-plans 為底、強制每個 task 綁定 spec_ids 的 planning skill。Use when the pipeline enters PLANNING after sw-bind-design-to-specs produced spec_ids[].
---

# sw-plan-with-specs

產出符合 superwagui `TaskBinding` 形狀的 implementation plan：每個 task 都要綁定
至少一個 spec id，且引用必須來自 bind 階段的產出。

## When to trigger
- Pipeline 進入 `PLANNING`（`specs_bound` gate 已過）。
- `sw-bind-design-to-specs` 已產出 `spec_ids[]`，需要據此 planning。

## Inputs
- Design（已核准）。
- `spec_ids[]`（來自 `sw-bind-design-to-specs` 的輸出）。

## How to run

1. 使用 `superpowers:writing-plans` skill 產出 plan 主體（任務分解、檔案、TDD
   步驟等照 writing-plans 的規則）。
2. 每個 task 必須是 `TaskBinding` 形狀（docs/specs/05 §5.2）：
   ```json
   {
     "task_id": "T1",
     "title": "...",
     "files": ["packages/.../src/x.ts"],
     "spec_ids": ["auth.login.session-created"],
     "verification": "pnpm test"
   }
   ```
3. `spec_ids` 只能引用 bind 階段產出的 ids。可以引用**尚未 `confirmed`** 的 spec
   （`generated`/`under_review` 是合法狀態，forward path 規則，docs/specs/05
   §5.8.0.3）——實作完成後才補 citation 並由 store 推到 `confirmed`。
4. **硬軌驗證（不得跳過）**：把 tasks 陣列存成 JSON（例如 `/tmp/sw-plan.json`），跑：
   ```bash
   npx tsx packages/orchestration/src/cli.ts validate-plan /tmp/sw-plan.json
   ```
   exit 0 才算完成；exit 1 必須逐條修復（缺 spec_ids、引用未知 id、空 plan）後重跑。

## Outputs
- Plan（tasks 陣列，每 task 含 `task_id`/`title`/`files`/`spec_ids`/`verification`）。
- `validate-plan` 驗證報告（pass/fail ＋訊息）。

## Failure behavior
- 缺 `spec_ids` 或引用未知 id → `validate-plan` exit 1；逐條修正後重跑，
  **不得**產生無 spec_ids 的 task，也不得假裝驗證通過。
- bind 階段沒有產出 `spec_ids[]` → 先回去跑 `sw-bind-design-to-specs`，
  不得憑空 invent spec ids。

## Hand-off
plan 交给後續 IMPLEMENTING 階段；gate 語意見 `docs/specs/06-GATES-AND-ENFORCEMENT.md`；
`READY_TO_IMPLEMENT` 的 `plan_has_spec_ids` gate 与本 skill 共用同一套驗證邏輯
（`validatePlanBinding`）。