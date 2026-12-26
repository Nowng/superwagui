---
name: sw-reverse
description: Use when the user has an existing codebase and wants to reverse-engineer requirements out of it — scan facts, mine EARS candidates, seed them into a spec store, and drive the review queue until confirmed specs bridge into the normal lifecycle.
---

# sw-reverse

把既有 code 逆向萃取成 spec：scan → mine → seed → review → confirm，然后
銜接回正常 forward lifecycle。完整文件見 `docs/specs/11-REVERSE-PATH.md`。

## When to trigger

- 使用者說「reverse 這個 repo / 把現有 code 變成 specs / 逆向我這份程式碼的需求」
- pipeline 尚未開始（IDLE）且工作目錄已有可掃描的 code（`sw scan` 的
  `looksLikeCodeRoot` 檢查會通過）
- 不適用：全新專案應走 forward 路徑（`sw-using-superwagui`）

## Inputs

| 輸入 | 必要 | 說明 |
| --- | --- | --- |
| `<repo>` | 是 | 要逆向的 code root（`sw scan` 的掃描對象） |
| `--store <root>` | 是 | Spec Store 路徑；不存在時 `sw seed` 自動建立（sourceRoot=repo） |
| `--repo <repoRoot>` | 建議 | citation 路徑的解析基準；與 store 分離時必帶 |
| candidates.json | mining 產物 | `SpecCandidateSchema` 陣列；mining 是 host model 的工作（從 facts 寫 EARS＋citation＋digest） |

## The procedure

```bash
# 1. 萃取 facts
sw scan <repo>                          # → <repo>/facts/facts.json

# 2. mining（model 工作）：從 facts 撰寫 candidates.json
#    每筆：id / type:"requirement" / ears / statement / sources[{path,startLine,endLine,digest}]
#    digest 用 computeDigest 對實際 code 計算——不要猜

# 3. seed：verified → under_review；unverified → unknown（rework pool）
sw seed candidates.json --store <root> --repo <repo> --by <who>

# 4. review queue：人工確認
sw review list --store <root>
sw review confirm <id> --store <root> --repo <repo> --by <reviewer>

# 5. 銜接 forward（cwd = workspace）
sw record specs --ids <confirmed-ids> --store <root>
sw record plan --file plan.json --store <root>
sw validate-plan plan.json
# → 之後 advance/verify 與 forward 專案完全相同
```

## Outputs

- `<repo>/facts/facts.json`（scan 產物）
- Store 內的 spec nodes：verified → `under_review`、unverified → `unknown`
- `sw seed` 的 `seed: P/T citation-verified; U under_review, K unknown` 摘要
- 銜接後：pipeline session 的 specIds/tasks 綁定＋auditable decision events

## Failure behavior

| 情況 | 行為 |
| --- | --- |
| candidates.json 不合 schema | `sw seed` exit 1，列明細；不寫入 store |
| citation digest 對不上 | 該筆落 `unknown`（永不 silently drop）；摘要計數 |
| confirm 一筆 `unknown` spec | exit 1：`confirm rejected: transition rejected: illegal_transition (unknown -> confirmed)` |
| reject 缺 `--note` | exit 2（reason 必填） |
| `record specs --ids` 帶 store 沒有的 id | exit 1，列 unknown ids |
| repo 不像 code root | `sw scan` 警告但不中斷 |

## Core discipline

1. **unknown discipline**：破 citation 的 candidate 落 rework pool，唯一出路
   是 rework（修正後重新 seed → `unknown → under_review` → 人工 confirm）。
2. **confirm 需要人**：`--by <who>` 必填；agent 不代替人類簽核。
3. **verify 全包**：`sw verify --store` 连 `unknown` nodes 一起验——rework
   pool 不會被遺忘，清不掉它就過不了 verify。