# Claude Code 整合模板（superwagui）

> 狀態：**模板**——未在本環境 e2e 實測（見 `docs/specs/12-MULTI-HARNESS.md` §12.3）。

## 內容

| 檔案 | 用途 |
|------|------|
| `settings.template.json` | SessionStart hook 配置模板（`${CLAUDE_PROJECT_DIR}` = 專案根） |
| `session-start.mjs` | hook 腳本：輸出 `sw-using-superwagui` bootstrap 到 stdout；零依賴、永不 exit 非 0 |

## 安裝

1. 把 `settings.template.json` 的 `hooks` 段合併進目標專案的 `.claude/settings.json`
   （或使用者全域 `~/.claude/settings.json`）。
2. 確認 `${CLAUDE_PROJECT_DIR}` 指向含 `extensions/claude-code/session-start.mjs` 的 repo 根；
   若 superwagui 在別處，設 `SUPERWAGUI_ROOT` 環境變數。
3. 開始新 session：SessionStart 會把 bootstrap 注入 context。

## 驗證（本 repo 內）

```bash
node extensions/claude-code/session-start.mjs   # 應輸出 bootstrap 本文
```

自動化測試：`tests/extensions/templates.test.ts`（JSON 有效、腳本輸出合法）。

## 限制

- 僅 SessionStart 一個 hook 點；Claude Code 無 `before_write` / `before_finish` 強 hook，
  強制力靠 bootstrap 規則＋`sw` CLI 狀態機 gate（06 §6.5）。