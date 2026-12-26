# 07. Directory Structure

## 7.1 Repository 結構（實際佈局，2026-12-26 review N2 更新）

```
superwagui/
├── README.md
├── LICENSE                          # MIT
├── NOTICE.md                        # 上游授權聲明（superpowers / wagui）
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── vitest.config.ts
│
├── docs/
│   ├── plans/                       # 各 phase 實作計畫（歷史記錄）
│   └── specs/                       # 00-12 編號規格文件
│
├── packages/
│   ├── core/                        # 共用型別（TaskBinding 等）
│   ├── spec-core/                   # wagui core vendored：spec store、EARS、citations
│   ├── orchestration/               # 狀態機、gate、pipeline、sw CLI
│   ├── spec-mcp/                    # wagui mcp vendored：swg_* 工具
│   └── skills/                      # sw-* 包裝 skills＋vendored superpowers skills
│
├── extensions/                      # 各 harness 的擴充
│   ├── pi/                          # index.ts（session_start 注入）
│   ├── claude-code/                 # session-start.mjs＋settings 模板
│   └── cursor/                      # rules.mdc＋mcp 模板
│
├── extractors/                      # 非 tree-sitter 語言的 extractor manifest
│
├── examples/
│   ├── counter-service/             # forward lifecycle demo fixture
│   └── reverse-demo/                # reverse path demo fixture
│
├── scripts/                         # phase demos＋perf 腳本
│
└── tests/
    ├── orchestration/               # 狀態機、gate、pipeline、CLI
    └── extensions/                  # harness 模板測試
```

> `repo/`（上游 superpowers/wagui 參考 tree）不進 git；早期提案中的
> `vendor/`、`hooks/`、`packages/mcp/` 未採用（見 7.2 決策與實際佈局）。

## 7.2 整合策略選項（實作時需選定一種並寫進文件）

### 選項 A：依賴式（初期建議）
- `superpowers` 與 `wagui` 以 git submodule 或 npm/pnpm 依賴引入。
- superwagui 只實作 orchestration 與包裝 skills。
- 優點：升級上游較容易。
- 缺點：版本對齊與 API 變動需追蹤。

### 選項 B：Vendoring（複製進來）
- 把需要的 skills / packages 複製進 `vendor/` 或直接合併。
- 優點：完全可控。
- 缺點：後續同步成本高。

**決策（Phase 2.5 修正，2026-12-26）：採用選項 B（Vendoring）**。
理由：wagui 未發布 npm（`@wagui/core`、`@wagui/mcp` 皆 `private: true`），依賴式
不可行；且產品定位是「使用者只安裝一套 superwagui，不再安裝 superpowers 與
wagui」。執行方式：
- wagui core → `packages/spec-core/`（@superwagui/spec-core）
- wagui mcp → `packages/spec-mcp/`（@superwagui/spec-mcp），16 個工具改名
  `wg_*` → `swg_*`，handler 邏輯與 core 狀態機/confirmed gate 零修改
- superpowers 15 個 skills → `packages/skills/`（原名保留）
- 授權聲明見根 `NOTICE.md`；細節見 `docs/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`

（原文建議「MVP 用選項 A」已被上述決策取代。）

## 7.3 關鍵檔案職責

| 路徑 | 職責 |
|------|------|
| `packages/orchestration/src/state-machine.ts` | 定義 pipeline 狀態與合法轉換 |
| `packages/orchestration/src/gates.ts` | 實作所有強制 gate |
| `packages/skills/sw-*/SKILL.md` | 各包裝 skill 的完整指令 |
| `extensions/pi/` | pi 的註冊與 MCP 掛載 |
| `extensions/pi/index.ts` | pi 的 SessionStart 注入（session_start hook） |
| `tests/orchestration/` | 狀態機與 gate 的單元測試 |

## 7.4 Skill 檔案格式

每個 skill 目錄至少包含：

```
sw-bind-design-to-specs/
├── SKILL.md              # 主指令（給模型看）
└── references/           # 可選參考資料
```

`SKILL.md` 必須包含：
- 何時觸發
- 輸入
- 輸出
- 失敗時怎麼辦
- 與前後 stage 的銜接方式

## 7.5 設定檔建議

提供專案層級設定（例如 `superwagui.config.json`）：

```json
{
  "specStoreRoot": ".superwagui/store",
  "strictMode": true,
  "allowFastPath": true,
  "requireSpecIdsOnTasks": true,
  "blockOnDrift": true,
  "harness": "pi"
}
```

`strictMode: true` 時，所有強制 gate 都生效。

> 決策（review N2）：實際執行期設定是 `.superwagui/session.json`（PipelineSnapshot，
> 由 `sw record` / `sw advance` / `sw verify` 維護）；`superwagui.config.json` 未採用，
> 上列 JSON 僅為初始提案。

## 7.6 給 coding agent 的結構約束

1. 新增 skill 時必須放在 `packages/skills/` 下，並更新本文件或對應索引。
2. 不得把核心狀態機邏輯散落在多個 skill 的提示詞裡；狀態機應集中在 `orchestration` package。
3. 與 wagui / superpowers 的介面變更必須有對應測試或至少文件註記。
