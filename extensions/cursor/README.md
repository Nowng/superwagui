# Cursor 整合模板（superwagui）

> 狀態：**模板**——未在本環境 e2e 實測（見 `docs/specs/12-MULTI-HARNESS.md` §12.3）。

## 內容

| 檔案 | 用途 |
|------|------|
| `superwagui-rules.mdc` | rules 模板（frontmatter `alwaysApply: true`），全程注入工作流程規則 |
| `mcp.template.json` | MCP 配置模板，`${workspaceFolder}` = repo 根；指向 `spec-mcp` bin |

## 安裝

1. 把 `superwagui-rules.mdc` 放進目標專案 `.cursor/rules/`。
2. 把 `mcp.template.json` 的 `mcpServers.superwagui` 合併進 `.cursor/mcp.json`。
3. **先 build**：`spec-mcp` 的 bin 指向 `dist/index.js`，使用前須完成 repo build。

## 限制

- Cursor 無 SessionStart 等強 hook 點；強制力來自 rules 描述＋MCP 工具＋`sw` 狀態機 gate
  （06 §6.5 的「模擬」層級），rules 可被使用者關閉。