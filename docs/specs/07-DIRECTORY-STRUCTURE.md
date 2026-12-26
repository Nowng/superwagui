# 07. Directory Structure

## 7.1 建議的 Repository 結構

```
superwagui/
├── README.md
├── LICENSE                          # MIT
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
│
├── docs/                            # 人類可讀文件
│   ├── architecture.md
│   ├── workflow.md
│   └── ...
│
├── packages/
│   ├── orchestration/               # 核心：狀態機、gate、pipeline 邏輯
│   │   ├── src/
│   │   │   ├── state-machine.ts
│   │   │   ├── gates.ts
│   │   │   ├── pipeline.ts
│   │   │   └── index.ts
│   │   └── package.json
│   │
│   ├── skills/                      # superwagui 自有 / 包裝 skills
│   │   ├── sw-using-superwagui/
│   │   ├── sw-bind-design-to-specs/
│   │   ├── sw-plan-with-specs/
│   │   ├── sw-verify-before-finish/
│   │   ├── sw-pipeline-status/
│   │   └── sw-fast-path/
│   │
│   ├── mcp/                         # 若需要統一 MCP 入口（可包裝 wagui）
│   │   └── ...
│   │
│   └── core/                        # 共用型別、設定、工具函式
│       └── ...
│
├── vendor/                          # 或使用 git submodule / npm 依賴
│   ├── superpowers/                 # 參考或嵌入的 skills（依整合策略）
│   └── wagui/                       # 參考或嵌入的 store / mcp / skills
│
├── extensions/                      # 各 harness 的擴充
│   ├── pi/
│   ├── claude-code/
│   └── ...
│
├── hooks/                           # SessionStart 等 hook 腳本
│
├── examples/                        # 範例專案與示範流程
│   └── mini-auth/
│
├── tests/
│   ├── orchestration/
│   ├── gates/
│   └── integration/
│
└── scripts/
    ├── bootstrap.md                 # 給 agent 的啟動說明
    └── dev-setup.sh
```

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
| `hooks/` | 各 harness 的 SessionStart 注入內容 |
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

## 7.6 給 coding agent 的結構約束

1. 新增 skill 時必須放在 `packages/skills/` 下，並更新本文件或對應索引。
2. 不得把核心狀態機邏輯散落在多個 skill 的提示詞裡；狀態機應集中在 `orchestration` package。
3. 與 wagui / superpowers 的介面變更必須有對應測試或至少文件註記。
