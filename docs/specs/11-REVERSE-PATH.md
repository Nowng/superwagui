# 11. Reverse Path（code → specs）

## 11.1 定位

Forward 路徑從需求開始（requirements → design → specs → plan → implement）。
Reverse 路徑相反：**先有 code**，從既有程式碼萃取 facts、mine 出 EARS spec
candidates、經人工審查確認後，**銜接回同一條 forward lifecycle**。

兩條路徑共用同一個 Spec Store、同一組 lifecycle states、同一組 gates——
reverse 只是 spec 的「出生方式」不同，確認之後的一切與 forward 完全相同。

## 11.2 路徑全貌

```
既有 code
  │  sw scan <repo>                    # tree-sitter 萃取 facts（函式/巨集/類別＋行範圍＋digest）
  ▼
facts/facts.json
  │  （host model mining：從 facts 撰寫 EARS candidates，附 citation＋digest）
  ▼
candidates.json                        # SpecCandidateSchema 陣列
  │  sw seed <candidates.json> --store <root> [--repo <repoRoot>]
  ▼
Spec Store
  ├─ citation 驗證通過 → status: under_review   # 進 review queue
  └─ citation 驗證失敗 → status: unknown        # 進 rework pool（永不 silently drop）
  │  sw review list / confirm / reject          # 人工審查
  ▼
confirmed specs
  │  ── 銜接點（見 11.5）──
  ▼
正常 forward lifecycle（SPEC_BINDING → PLANNING → IMPLEMENTING → … → DONE）
```

## 11.3 各步驟語意

### `sw scan <repo> [--out <facts.json>]`

用 tree-sitter 掃描 repo，萃取 function/macro/class facts（檔名、行範圍、
digest），寫入 `<repo>/facts/facts.json`。印 fileCount/factCount/byLanguage/
skipped 摘要。repo 不像 code root 時警告但不中斷（可能是空 repo 或純文件）。

### mining（host model 的工作，不是 CLI）

mining 是 agent/model 從 facts 撰寫 EARS candidates 的過程：每條 candidate
包含 `id`、`type: "requirement"`、`ears`、`statement`、`sources[]`（指向實際
程式碼行範圍＋`computeDigest` 計算的 digest）。`examples/reverse-demo/` 烘焙
了這一步的產出示範。

### `sw seed <candidates.json> --store <root> [--repo <repoRoot>] [--by <who>]`

讀入 candidates（`SpecCandidateSchema` 驗證，非法 → exit 1 列明細），用
`verifyCandidates(candidates, repoRoot)` 驗每筆 citation 的 digest：

- **verified** → `upsert` 為 `under_review`（進 review queue）
- **unverified** → `upsert` 為 `unknown`（進 rework pool）

store 不存在時以 `create:true, sourceRoot:repoRoot` 建立——sourceRoot 讓後續
`sw verify --store` 能用同一份 citation 路徑空間验證。逐筆印 verdict＋
`seed: P/T citation-verified; U under_review, K unknown` 摘要。

### `sw review`

- `list [--store <root>] [--status <s>] [--limit <n>]`：預設列 `under_review`
  queue（id/status/title）。
- `confirm <id> --store <root> [--repo <repoRoot>] --by <who> [--note]`：
  `transition(id, 'confirmed')`。被 lifecycle gate 拒時印原因 exit 1
  （`no_sources`/`unverified_sources`/illegal transition）。`--repo` 让 gate
  的 citation 重验指向正確的 source root。
- `reject <id> --store <root> --by <who> --note <reason>`：note 必填（否則
  exit 2），transition 到 `unknown`（進 rework pool）。

## 11.4 Unknown discipline（核心規則）

1. **永不 silently drop**：citation 驗證失敗的 candidate 不会消失，它落在
   `unknown` 狀態的 rework pool，直到被修正或處置。
2. **unknown 不可 confirm**：lifecycle 禁止 `unknown → confirmed`（gate 直接
   拒绝，exit 1）。唯一合法出路是 rework。
3. **rework**：修正 candidate（正確的 citation/digest）後重新 `sw seed`——
   同 id upsert 使狀態走 `unknown → under_review`（合法轉換），再走人工
   confirm。
4. **verify 全包**：`sw verify --store` 验的是 store 裡**所有** nodes（含
   unknown）的 citations——rework pool 裡的破 citation 會使 verify 失敗，
   除非先 reject 或修正。這保證 rework pool 不會被遺忘。

## 11.5 與 forward 流程的銜接點

Reverse path 的產出是 **confirmed specs**。銜接需要三個決定，全部透過
`sw record` 記成 auditable decision events（見 Phase 5）：

1. `sw record specs --ids <confirmed-ids> --store <root>`
   ——把 confirmed ids 綁進 pipeline session（ids 對 store 驗證，unknown id
   → exit 1）。gate `specs_bound` 由此消費。
2. `sw record plan --file <plan.json> --store <root>`
   ——task plan 的 `spec_ids` 必須全部是 store 裡存在的 id（validatePlanBinding）。
   gate `plan_has_spec_ids` 由此消費。
3. `sw validate-plan <plan.json>` ——結構檢查，advance 出 PLANNING 前跑。

之後 `advance`/`verify` 的行為與 forward 專案完全相同：citations 與 drift
checks verify mined specs against 它們被 mining 出來的同一份 code。

完整可跑示範：`examples/reverse-demo/README.md`（walkthrough＋銜接點＋
rework discipline）與 `node scripts/phase6-demo.mjs`。

## 11.6 已知限制

- mining 本身（facts → EARS candidates）是 host model 的工作；本 repo 提供
  schema、驗證、烘焙好的示範產物，但不含 LLM mining pipeline。
- `sw review list` 只列 id/status/title；完整 EARS 內文請直接看 store。
- reject 不會删除 spec——它回到 unknown pool，需要後續 rework 或手動處置。