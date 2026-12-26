# superwagui

**規格驅動 + 強制流程的 AI 軟體開發系統**

本專案目標是把 `obra/superpowers` 的強制開發方法論與 `Nowng/wagui` 的規格真實性、引用驗證、漂移偵測能力整合成一套**盡可能全自動**的開發流程。

## 核心承諾

1. Agent 在關鍵節點**必須**觸發對應技能，不能跳過。
2. Spec Store 是整個開發過程的**單一真相來源**（Single Source of Truth）。
3. 每一個實作任務都必須關聯到至少一個已驗證的 Spec。
4. 程式碼變更後會自動偵測與 Spec 的漂移，並阻擋不安全的完成。
5. 流程由 superpowers 主導，規格細節由 wagui 機制處理。

## 文件導覽（請 coding agent 依序閱讀）

| 檔案 | 用途 |
|------|------|
| `00-README.md` | 本檔，專案總覽與導覽 |
| `01-VISION-AND-GOALS.md` | 願景、目標、成功定義、非目標 |
| `02-ARCHITECTURE.md` | 整體架構、元件、資料流、責任邊界 |
| `03-CORE-WORKFLOW.md` | 強制開發 pipeline 的詳細步驟與觸發點 |
| `04-SKILLS-AND-TRIGGERS.md` | 技能清單、觸發條件、強制性規則 |
| `05-SPEC-STORE-INTEGRATION.md` | Spec Store 資料模型、生命週期、與流程的綁定 |
| `06-AUTOMATION-AND-HOOKS.md` | 全自動化機制、SessionStart、強制檢查點 |
| `07-DIRECTORY-STRUCTURE.md` | 建議的 repo 結構與檔案職責 |
| `08-IMPLEMENTATION-PHASES.md` | 分階段實作計畫與優先順序 |
| `09-ACCEPTANCE-CRITERIA.md` | 每個階段的驗收標準 |
| `10-CODING-AGENT-INSTRUCTIONS.md` | 給下游 coding agent 的執行指令與約束 |
| `11-REVERSE-PATH.md` | Reverse 路徑（code → specs）全貌與 unknown discipline |
| `12-MULTI-HARNESS.md` | 多 harness 支援矩陣（pi / Claude Code / Cursor / 通用）與限制 |

## 授權

本專案基於 MIT 授權的 superpowers 與 wagui 進行整合與延伸。新專案同樣採用 MIT License。

## 命名

- 專案名稱：`superwagui`
- 技能前綴建議：`sw-`（superwagui）或保留原有 `wg-` / superpowers 技能名稱並加上整合層
- MCP server 名稱建議：`superwagui`

---

**給 coding agent 的第一條指令**：請完整閱讀本目錄下所有 `.md` 檔案後，再開始任何實作。不得跳過任何規格檔。
