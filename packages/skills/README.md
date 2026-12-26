# superwagui skills package

- `sw-using-superwagui` — bootstrap：新 session／新開發請求的強制流程宣告（先看狀態、IDLE 先 `sw advance CLARIFYING`）。
- `sw-pipeline-status` — 回報 pipeline 狀態、合法下一步、_blocked_ 原因。
- `sw-bind-design-to-specs` — 從已核准 Design 建立 spec 節點、產出 `spec_ids[]`（SPEC_BINDING）。
- `sw-plan-with-specs` — 以 writing-plans 為底、強制每個 task 綁定 `spec_ids` 的 planning（PLANNING）。
- `sw-verify-before-finish` — 「無通過報告不得宣稱完成」：測試＋citation verification＋drift check（VERIFYING）。
- `sw-fast-path` — 允許的小變更快速通道：先記錄理由再動作（fast-path audit）。
- `sw-reverse` — Reverse 路徑（code → specs）：scan → mine → seed → review → confirm → 銜接 forward lifecycle；unknown discipline。

## Vendored process skills（superpowers, MIT © 2025 Jesse Vincent — see /NOTICE.md）

保留原名收編，`superpowers:` 前綴引用已清除（同套件內技能互引直接用名稱）：

- `brainstorming`、`writing-plans`、`executing-plans`、`subagent-driven-development`
- `test-driven-development`、`systematic-debugging`、`verification-before-completion`
- `requesting-code-review`、`receiving-code-review`
- `finishing-a-development-branch`、`using-git-worktrees`、`dispatching-parallel-agents`
- `writing-skills`、`using-superpowers`、`diagnosing-superpowers`
