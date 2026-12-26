# 12 — 多 Harness 支援（Multi-Harness）

> 規格來源：`06-AUTOMATION-AND-HOOKS.md` §6.5、`02-ARCHITECTURE.md` §2.6（優先序 pi → Claude Code）、
> `07-DIRECTORY-STRUCTURE.md` §7.1（extensions/）。本文件是 Phase 7 T4 的交付規格。

## 12.1 支援矩陣

| Harness | 整合方式 | Bootstrap 注入 | 強制力來源 | 狀態 |
|---------|----------|----------------|------------|------|
| **pi** | `extensions/pi/index.ts`（extension + skills 註冊 + MCP server 註冊） | `context` handler 回傳 bootstrap（不寫入 session history，session_start/session_compact 重arm） | pi extension API ＋ orchestration 狀態機 gate | ✅ 已實作（Phase 4） |
| **Claude Code** | `extensions/claude-code/`：SessionStart hook 模板（`settings.template.json` ＋ `session-start.mjs`） | SessionStart hook 的 stdout 注入 context | hook 注入 ＋ skill 描述 ＋ orchestration 狀態機 | 📄 模板（未在本環境 e2e 實測） |
| **Cursor** | `extensions/cursor/`：rules 模板（`.mdc`）＋ MCP 配置模板（`mcp.template.json`） | rules `alwaysApply: true` 全程注入 | rules 描述 ＋ MCP 工具 ＋ orchestration 狀態機 | 📄 模板（未在本環境 e2e 實測） |
| **其他 / 通用** | `packages/skills/sw-*/SKILL.md` ＋ `sw` CLI | 由 harness 的 skill/規則機制載入 | skill 描述 ＋ orchestration 狀態機（最弱） | ✅ 文件與 CLI 已備 |

## 12.2 各 harness 細節

### pi（完整支援）
- extension：`extensions/pi/index.ts`，於 `session_start`/`session_compact` 重arm、`context` handler 注入
  `packages/skills/sw-using-superwagui/SKILL.md` 內容（去 frontmatter）。
- MCP：`packages/spec-mcp/`（bin：`superwagui-mcp` → `dist/index.js`），16 個 store 工具。
- 測試：`tests/extensions/pi-extension.test.ts`。

### Claude Code（模板）
- `extensions/claude-code/settings.template.json`：SessionStart hook 指向 `session-start.mjs`，
  路徑以 `${CLAUDE_PROJECT_DIR}` 表示專案根。安裝方式：把 `hooks` 段合併進目標專案的
  `.claude/settings.json`（或 `~/.claude/settings.json` 全域）。
- `extensions/claude-code/session-start.mjs`：零依賴 node 腳本；由腳本位置推導 repo root
  （或 `SUPERWAGUI_ROOT` 環境變數覆寫），讀取 `sw-using-superwagui` SKILL.md（去 frontmatter）
  並輸出到 stdout（SessionStart hook 的 stdout 會成為 context）。找不到檔案時輸出警告行、exit 0
  （不阻斷 session 啟動）。
- 限制：SessionStart 之外的 hook 點（user_message、before_write 等）Claude Code 無對應強 hook，
  依 06 §6.5 以 skill 描述＋狀態機模擬，本模板未實作。

### Cursor（模板）
- `extensions/cursor/superwagui-rules.mdc`：rules 模板，frontmatter `alwaysApply: true`；
  安裝方式：放進目標專案 `.cursor/rules/`。內容要求 agent 遵循 sw 工作流程（先 specs、
  結束前 verify、fast path 須記錄）。
- `extensions/cursor/mcp.template.json`：MCP 配置模板，`${workspaceFolder}` 指向 repo root；
  安裝方式：合併進 `.cursor/mcp.json`。注意 `spec-mcp` 的 bin 指向 `dist/`，使用前須先 build
  （`pnpm build`（repo 根）或 `pnpm --filter @superwagui/spec-mcp build`）。
- 限制：Cursor 無 SessionStart hook 等強 hook 點；強制力來自 rules＋MCP 工具＋狀態機，
  屬 06 §6.5 的「模擬」層級。

## 12.3 限制（06 §6.5 明示）

1. **模板未 e2e 實測**：Claude Code 與 Cursor 的實際 hook/rules 行為無法在本環境驗證；
   交付物僅保證「檔案存在、JSON 有效、hook 腳本輸出合法」（見 `tests/extensions/templates.test.ts`）。
2. **無強 hook 的 harness 只有模擬強制力**：skill/rules 描述可被忽略；最終防線始终是
   orchestration 狀態機 gate（`sw advance`/`sw verify`）與 CI。
3. **MCP 需要 build 產物**：spec-mcp bin 指向 `dist/index.js`，模板使用端須先 build。
4. **bootstrap 內容單一來源**：所有 harness 注入的都是同一份
   `packages/skills/sw-using-superwagui/SKILL.md`，避免行為分歧。