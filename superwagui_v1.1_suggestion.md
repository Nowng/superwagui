# superwagui v1.1 開發建議書

- **日期**：2026-12-27
- **來源**：v1.0 全量壓力測試（tshaipau，1038 specs／1038 facts）後的应用评估，经用户采纳（2026-12-27）
- **用途**：v1.1 开发规划的输入文件；下列条目即规划范围基准

---

## 一、v1.0 做得好的（保持，别动）

1. **Gate enforcement 实际有效**：G1 测试中 3 个预期 gate 阻挡全部生效；1038 specs bulk confirm、verify 抓真问题（B-1 drift false positive 被压力测试抓出并修复）。
2. **逆向路径可扩展**：1038 facts → candidates → seed → bulk confirm → coverage 1038/1038，次秒级完成。
3. **MCP tool surface 对 agent 友善**：W-5 SpecNode schema 暴露、negative case isError=true、与 CLI 1:1  workflow 对应。
4. **Zero-dep bundle＋bootstrap**：bare clone 可安装、graceful degradation（缺 node_modules 时提示而非崩溃）。
5. **Audit trail**：events.jsonl append-only；override／fastpath 需 --by/--reason。
6. **doctor／status 快速 orient**：新 session 一眼看清状态。

## 二、缺的功能（测试中实际撞到的）

1. **Review 决定无 undo**：confirm／reject 经 CLI 不可逆；state machine 允许 confirmed→under_review（rework）但 CLI 无 `review undo`／transition 命令——唯一回法是 MCP `swg_spec_transition`；bulk confirm 错了在 CLI 面救不回来。
2. **Supersede／revision workflow 只有 MCP 且薄**：数据模型支援 supersede（supersedes edge）但 CLI 无命令；MCP `swg_spec_transition` 是 generic（to: string），无引导式「revise spec X replacing Y」自动建 edge 流程。建议第一级 CLI（如 `sw review supersede <id> --replaces <old>`）。
3. **Pipeline 状态工具只有 CLI**：status／advance／record design|specs|plan／override／fastpath 不在 MCP；MCP-only client（其他 harness）无法驱动 pipeline lifecycle——harness-agnostic 的最大表面缺口。
4. **无增量／watch scan**：scan 每次全 repo；1038 files 尚可，巨大 repo 无 --changed-since 或 watch mode；B-3 auto-rescan 使全 scan 成默认行为——值得监控。**（低优先）**
5. **Plan↔spec binding 只有 validate**：validate-plan 查结构、record 时 cross-check spec ids；无「哪些 specs 未绑定／orphaned in plan」视图（coverage 是 code↔spec）；plan↔spec coverage 才完整 traceability。

（minor）无 dossier 之外的 export／import：dossier 可出、无 round-trip import（从 dossier re-seeding）。

## 三、多余／可裁剪的

1. **Legacy `facts/facts.json` fallback**（W-8／W-9 相关）：过渡相容——一个 release cycle 后应移除，避免双来源 confusion（doctor／coverage 不对称的根因）。
2. **CLI 与 MCP 工具重叠**：seed／scan／review 双面——intentional dual-surface 但双倍维护／测试表面（每个行为修复要做两次——W-9 就是 CLI 修了 MCP handler 没修）；建议共享「application service」层支撑两面。
3. **`swg_spec_note`／`swg_spec_link`／`swg_spec_query`／`swg_spec_search`**：四个相邻 spec 操作工具；query vs search 重叠可疑（差异不明）；应合并或给更清晰 description。
4. **fastpath**：压力测试全程零使用；criteria（trivial changes）实务上「just do it」；sw-fast-path skill＋CLI＋tests 是维护负担；keep or cut——判断题。
5. **22 skills 太多**：15 个 inherited superpowers skills 与现代 agent 既有行为重叠（writing-plans、executing-plans...）；pi harness 已有 plan／execute 模式；skill bloat 稀释 bootstrap 注意力；sw-*（7 个）是差异化；考虑裁剪无 enforcement 价值的 inherited skills。

## 四、Bootstrap 具体建议

- **现况**：`extensions/pi/index.ts` 经 context handler 注入 sw-using-superwagui SKILL.md，session_start／session_compact re-arm（BOOTSTRAP_MARKER＋timestamp），zero-dep、用 bundled bin/sw.mjs。
- **Gap／建议**：无 repo-awareness——不检测是否 superwagui-managed repo（store 存在？）、不在 session start 给 `sw doctor`／current state 提示。建议在 bootstrap 加「state snapshot」行（如 "pipeline: IDLE, store: N specs, next: CLARIFYING"）让 agent 立即 orient；注意 bootstrap 在每个 session 都跑（包含非本 repo）——需 cheap／gated（仅检测到 .superwagui/ 或 store 时）。

## 五、Overall verdict ＋ Top 3 建议

核心功能（enforced pipeline＋spec store with citations／digests＋review governance）solid、经 1038-spec 实战验证；rough edges 多为 path／facts resolution 不一致（已修）与 CLI／MCP 不对称（系统性主题）。

Top 3：
1. **CLI／MCP 统一在共享 service layer**（消除 W-9 类 bug——同一行为修两次）
2. **CLI 加 rework／supersede／undo**
3. **Pipeline lifecycle 经 MCP 暴露**（或明确文件说 MCP 是 spec-store-only、pi CLI 是 pipeline driver）

---

*本文件为规划输入；具体设计以 superwagui pipeline 的 DESIGN 阶段产出为准（docs/superpowers/specs/）。*