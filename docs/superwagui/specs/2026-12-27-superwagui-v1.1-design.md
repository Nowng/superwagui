# superwagui v1.1 Design — Shared Service Layer & Governance Surface Completion

- **日期**：2026-12-27
- **輸入**：`superwagui_v1.1_suggestion.md`（v1.0 壓力測試評估，用戶採納 2026-12-27）
- **狀態**：待 DESIGN_REVIEW 核准
- **架構決策**：Approach A（共享 service layer）——用戶已選定（2026-12-27）

## Intent and why

v1.0 全量壓力測試（tshaipau，1038 specs）驗證了核心價值：enforced pipeline、spec store（citations/digests）、review governance。實測撞到的 rough edges 集中兩類：

1. **path/facts resolution 不一致**——已在 v1.0.x 修復（W-8/W-9、B-2/B-3），但修法是在 CLI 與 MCP 兩面各修一次（W-9 的教訓：CLI 修了、MCP handler 沒修）。
2. **CLI/MCP 不對稱**——review 不可逆、pipeline lifecycle 只有 CLI、spec 操作雙面重疊。

v1.1 的目标是根除第 1 类的系統性成本（共享 service layer），補齊第 2 类的治理缺口（rework/supersede、pipeline via MCP、plan↔spec coverage），並執行裁決項（fastpath removal、skill pruning、legacy path retirement、bootstrap snapshot）。

## Goals

1. **共享 application service layer**：CLI 與 MCP 都變薄殼，同一行為只實作一次（多餘#2；根除 W-9 類 bug）
2. **Review 可逆**：`rework`（undo confirm/reject）與引導式 `supersede` CLI（缺#1、#2）
3. **Pipeline lifecycle 經 MCP 暴露**：status/advance/record（缺#3；harness-agnostic）
4. **Plan↔spec binding coverage 視圖**（缺#5）
5. **Facts 路徑統一**：移除 legacy `facts/facts.json` fallback（多餘#1）
6. **Tool surface 澄清**：query vs search description 明確化（多餘#3）
7. **裁決項執行**：fastpath removal（多餘#4）、skill pruning 22→15（多餘#5）
8. **Bootstrap state snapshot**：gated、cheap、repo-aware（建議書§四）

## Non-goals

- 增量／watch scan（缺#4）→ 延至 v1.2（評估已標低優先；B-3 auto-rescan 已缓解痛點）
- dossier round-trip import（minor 項，未採納）
- 新 harness 支援、GUI、新語言 runtime
- MCP 暴露 `override`（保留 CLI-only——`--by/--reason` 的人為摩擦就是設計）
- 改動 wagui/superpowers 上游 source tree（repo/ 僅供 reference）

## Anti-goals

- 不削弱 gate enforcement（gates 全部留在 service layer 强制）
- 不破坏 audit trail（events.jsonl append-only、`--by/--reason` 慣例）
- 不破坏 zero-dep bundle（`bin/sw.mjs`、`bin/spec-mcp.mjs` esbuild）與 `pi install git:...` 安裝流
- service layer 不變成新 monolith：argument parsing、exit codes、stdout 格式留在各表面薄殼

## Constraints

- Zero-dep bundle 必须继续成立（esbuild、node builtins only；QuickJS 相容於 pi extensions）
- 現有測試全綠（430/430 基準；裁剪項的測試隨功能移除，新行為必须有新測試——TDD）
- MIT license 相容（wagui + superpowers 血統）
- 套件間不得產生 import cycle
- 已安裝 clone 的升級路徑（git pull）不中斷

## Approach（已選：A）

**A. 共享 service layer（選定）**：新套件 `packages/app-service` 持有 Pipeline/session/gates/state-machine（自 orchestration 移入）＋ SpecService（store 操作、facts resolution、scan、verify gates）＋ PlanCoverage（WS4）。依賴：`@superwagui/core`（共享型別：PipelineState/GateId/TaskBinding 等）與 `@superwagui/spec-core`（store 實作）——core 是純型別套件，依賴它不构成 cycle（core 不依賴 app-service）。`orchestration/cli.ts` 與 `spec-mcp/server.ts` 变為薄殼（parsing＋schema＋service 呼叫）。

**WS1 范疇界定**：service layer 收的是「兩面共享的邏輯」。CLI-only 的一次性命令（`seed`、`validate-specs`、`validate-plan`、`dossier`、`doctor`）保留在 CLI 薄殼內直接呼叫 orchestration 模組——它們沒有 MCP 對應面，搬進 service 是过度抽象。「薄殼」指 parsing/路由/exit codes，不是「所有邏輯必须进 service」。Coverage（WS4）歸 PlanCoverage service，不在 SpecService。
- Trade-off：現在支付一次大重構；換掉雙面維護的根因，且缺#3 不需要 spec-mcp→orchestration 耦合即成立。

**B. 維持雙面＋文件界定（否決）**：MCP 文件化為 spec-store-only、pipeline 走 pi CLI。零重構，但 W-9 類成本保留、缺#3 降级為文件說明——用戶已明確選 A。

**C. spec-mcp 直接 import orchestration Pipeline（否決）**：造成 spec-mcp→orchestration 耦合、CLI 實作仍雙份、多餘#2 未解。

## Workstreams

### WS0 — Pre-refactor cleanup（純刪除，先做：搬移表面變小）

**多餘#4 fastpath removal**
- 移除：`sw fastpath` CLI 命令、`packages/skills/sw-fast-path/`、session ctx `fastPaths` 欄位處理、相关 gates 分支、測試
- 舊 session.json 含 `fastPaths` → 容忍（忽略），不報錯
- 依據：壓力測試全程零使用；criteria 實務上「just do it」；維護成本高於價值

**多餘#1 legacy facts path retirement**
- 移除 doctor 的 `facts/facts.json` fallback；scan/coverage/verify 只認 `.superwagui/facts.json`
- legacy 檔存在且新路徑不存在 → 提示「run `sw scan` to migrate」（不自動讀取、不自動搬移）
- 依據：W-8/W-9 已建立新路徑一個 release cycle；雙來源是 doctor/coverage 不對稱的根因

**多餘#5 skill pruning（22→15）— 我的判斷，gate 可修正**
- 移除 6 個與 harness／sw-* 重疊的 inherited skills：
  - `executing-plans`、`writing-plans`（職責由 `sw-plan-with-specs` 覆蓋）
  - `subagent-driven-development`、`dispatching-parallel-agents`（harness 的 acp_delegate 覆蓋）
  - `using-superpowers`（bootstrap 已注入 `sw-using-superwagui`）
  - `verification-before-completion`（職責由 `sw-verify-before-finish` 覆蓋）
- 保留：`brainstorming`、`test-driven-development`、`systematic-debugging`、`writing-skills`、`using-git-worktrees`、`finishing-a-development-branch`、`receiving-code-review`、`requesting-code-review`、`diagnosing-superpowers` ＋ 7 個 sw-*
- 移除後 grep 全部剩餘 skills/docs/bootstrap 的 references 並更新

### WS1 — Shared service layer（多餘#2；WS2–WS4 的地基）

- 新套件 `packages/app-service`（依赖 @superwagui/core 型別＋spec-core）：
  - **PipelineService**：session 讀寫、advance、record design|specs|plan|review、override、status/legalNext——自 `packages/orchestration` 移入（Pipeline、session store、gates、state-machine）
  - **SpecService**：store 操作（get/query/search/upsert/confirm/reject/transition/link/note、bulk）、facts resolution（W-9 規則：`--out` 位置優先、`.superwagui/facts.json` 預設）、scan、factsAreStale auto-rescan、verify 三 gate（tests/citations/drift）
  - **PlanCoverage**（WS4 用）
- `orchestration/cli.ts`：argument parsing、flags、exit codes、stdout 格式——全部保留，實作改為 service 呼叫
- `spec-mcp/server.ts`：zod schema、MCP 回應格式——保留，handler 改為 service 呼叫
- **行為等價**：現有測試（除 WS0 移除項）必须不改即過；任何输出变化都是 bug
- 交给 builder：確切檔案搬移清單、re-export shims、套件命名細節（约束：無 import cycle）

### WS2 — Review 可逆（缺#1、#2）

技術事實（已驗證）：spec-core `LEGAL_TRANSITIONS` 中 `confirmed→under_review` 与 `unknown→under_review` 都是合法 edge；reject 的實作是 transition 到 `unknown`（`cli.ts` review reject）；`canTransition` 對 to=under_review 無額外 gate。superseded/deleted 為終態。

**`sw review rework <id> --by <who> [--note <reason>]`**（`--by` 必填——audit trail 哲学）
- confirmed|unknown → under_review（走既有 `store.transition()`，audit event 自動記錄）
- 覆盖情境：bulk confirm 錯頭、reject 後反悔
- superseded 不可 rework（終態）——補救路径是 supersede 反向操作或新 spec，文件说明
- MCP 對應：`swg_review_rework`（命名交给 builder，守 swg_ 前綴慣例）

**`sw review supersede <old-id> --from <new.md> --by <who> [--note <reason>]`**（`--by` 必填，與 rework 一致——supersede 同样改動治理狀態）
- 引導式流程（一次命令完成、gate 全满足）：
  1. 自 `<new.md>` 建立新 spec（status: generated）
  2. `store.link(oldId, { type: "supersedes", to: newId })`——successor edge 挂在 old 上，欄位名 `to`（spec-core `SpecEdgeSchema`，spec.ts:56；fixture：store.test.ts:127）；满足 `canTransition` 的 `missing_successor_edge` gate
  3. `store.transition(oldId, "superseded", { by, note })`——gate 要求 supersedes edge＋review event，guided flow 全部满足
  4. 新 spec 自動 transition `generated→under_review`（合法 edge、無額外 gate），进入队列
- `--from` 檔案格式＝現有 spec markdown（frontmatter＋body）；inline 快速修订（--title/--statement）交给 builder 决定是否加
- MCP 對應：`swg_review_supersede`

### WS3 — Pipeline lifecycle via MCP（缺#3）

- 新 MCP tools（經 PipelineService，gates 照强制）：
  - `swg_pipeline_status`（state、legalNext、blocked）
  - `swg_pipeline_advance`（to state）
  - `swg_pipeline_record`（what: design|specs|plan|review；參數對齐 CLI flags）
- **Session/store 解析規則**（消除 CLI/MCP 不对称——W-9 原则套用到 session）：三個 tool 均接受可選 `root` 參數（預設 cwd）；session 解析為 `<root>/.superwagui/session.json`、store 解析走 SpecService 的 W-9 規則（同一實作）。`swg_store_open` 保留為便利機制，但 pipeline tools 不依赖它——per-call 显式解析，避免 module-level state 与 harness 生命週期耦合
- **刻意不暴露**：`override`（CLI-only，人為摩擦是設計）、fastpath（WS0 已移除）
- 效果：MCP-only client（其他 harness）可驅動完整 lifecycle；pi CLI 行為不变

### WS4 — Plan↔spec coverage（缺#5）

- `sw plan coverage [--store <root>]` ＋ MCP `swg_plan_coverage`
- **Plan 来源**：session ctx 的 `tasks`（`record plan` 写入的 TaskBinding[]）
- **無 session／無 plan**：大声報錯「no plan recorded — run `sw record plan` first」＋非零 exit code（MCP 回 isError）——不輸出空結果（loud-failure 哲學）
- 輸出兩個方向：
  - **unbound**：store 中未被任何 plan task `spec_ids` 引用的 specs（可能漏綁）。排除 `deleted`／`superseded`（終態不要求 binding）；其余状态全计入，但**按 status 分組标注**（generated 未綁＝可能正常；confirmed 未綁＝真缺口）
  - **orphaned**：plan task 引用但 store 中不存在的 spec ids（以 id 不在 store 為準，任何状态）
- 唯讀視圖；補完 code↔spec（既有 coverage）之外的 plan↔spec traceability

### WS5 — Tool surface 澄清（多餘#3）

調查结论（已驗證 `server.ts`）：`swg_spec_query`＝結構化过滤（status/type/nature/missingEvidence）；`swg_spec_search`＝全文/子字串搜索。**兩者語意不同，不是重疊**。
- 決定（我的判斷）：**不合并**（合并会让 schema 变复杂而無收益）；改寫兩個 description 讓区别明確（structured filter vs full-text search），並在 sw-using-superwagui skill 文件中补一句选择指引
- `swg_spec_note`／`swg_spec_link` 維持獨立（不同操作：annotation vs edge）

### WS6 — Bootstrap state snapshot（建議書§四）

- `extensions/pi/index.ts`：偵測 workspace 有 `.superwagui/`（session.json 或 store）時，注入 context 加一行：
  `superwagui: pipeline <STATE>, store: <path> (<N> specs)`
- **不含 legalNext**：session.json 只存 `{state, ctx}`，extension 無法 import workspace 套件、也不 spawn CLI——若在 extension 重復 state table 就是第三份 transition 邏輯（正是本設計要根除的 W-9 類 drift）。legalNext 由 `sw status`／`swg_pipeline_status` 提供；snapshot 是 pointer 不是完整 status
- **cheap＋gated**：直接讀 session.json（不 spawn CLI）；spec 計數＝目錄檔案计数（不解析 store）；非 superwagui repo 零額外输出
- Zero-dep、QuickJS 相容维持；session_start/session_compact re-arm 机制不变

## Phasing（建議順序）

| Phase | 內容 | 理由 |
|-------|------|------|
| 0 | WS0（fastpath removal、legacy path、skill pruning） | 純刪除——搬移表面變小 |
| 1 | WS1（service layer） | 地基；之後每個新表面 build once expose twice |
| 2 | WS2（rework/supersede＋MCP 對應） | 治理缺口最高頻 |
| 3 | WS3（pipeline MCP）＋WS4（plan coverage） | 新表面，直接建在 service 上 |
| 4 | WS5（descriptions）＋WS6（bootstrap snapshot）＋docs/release notes | 收尾 |

## Verification（Definition of Done）

1. `pnpm test` 全綠（基準 430 扣除 WS0 移除測試、加上新測試）；typecheck clean
2. Bundle 重建、zero-dep 驗證（bare clone smoke）
3. **tshaipau re-stress**：seed → bulk confirm → `rework` 数笔 → `supersede` 一笔 → `plan coverage` → verify 全綠。tshaipau＝GitHub `Nowng/tshaipau`（外部 repo，可 re-clone 到 /tmp）；若不可达，替代＝以 repo 內 fixture corpus 或合成 stress corpus（generate 百级 specs＋facts）执行同一序列
4. **Installed-clone drill**：`pi install git:...` → MCP tools 清单含新 pipeline/review tools；bootstrap snapshot 在 superwagui-managed session 出現、在无关 repo 不出現
5. **W-9 regression probe**：任一行為修正（如 rework 的 gate）在 CLI 與 MCP 兩面同时生效——共享 service 的直接验证

## Left to the builder

- app-service 的确切檔案布局（约束：無 cycle；shims 可）
- supersede edge 方向细节（以 `canTransition` gate＋現有 fixtures 為準）
- session schema 對移除後 `fastPaths` 欄位的容忍機制
- rework/supersede 的确切 flag 名（本文件已给提案）
- MCP tool 命名細節（守 `swg_` 前綴）
- bootstrap snapshot 的計數實作方式

## Open judgment calls（DESIGN_REVIEW 时請用户確認）

1. **fastpath 裁掉**（多餘#4）——採納清單含它，但這是移除既有功能，明確確認
2. **skill pruning 的 6 個清单**（多餘#5）——我的具體建議，可增删
3. **缺#4 延 v1.2**——確認
4. **WS5 改 description 而不合并 tools**——我的判断