# Backlog

Tracked work deferred past the current release. Each item records what was
observed, the evidence, the decision, and a proposed fix.

## v1.3 candidates — from the v1.2 stress test (2026-12-27 / 2026-12-28)

Source: full stress pass over `/tmp/tshaipau` (1038 facts / 49 source files),
covering CLI commands, the spec/pipeline lifecycle, all 22 MCP tools (two
probe passes), legacy detection, and edge cases. Focus for v1.3: **process and
feature completeness, and robustness** — superwagui must be a durable,
practical agentic tool.

> **Status update (v1.8):** B1, B2, A1, A2, A3, and V1 below were fixed in
> v1.6.0 (see CHANGELOG `[1.6.0]`). They remain listed here for historical
> reference. R2 (orphan-spec/edge cleanup) and T1 (large stress test) remain
> open.

---

### Bugs (confirmed)

#### B1 — `swg_review_supersede` is not atomic on an unconfirmed spec  · severity: Medium
- **Observed:** superseding a spec whose status is not `confirmed` leaks partial
  state. The handler (`packages/spec-mcp/src/server.ts:701-738`) runs
  `service.upsert(new)` → `service.link(old→new)` → `service.transition(old,
  "superseded")`. The first two writes persist to disk; the transition then
  fails because `under_review → superseded` is illegal
  (`packages/spec-core/src/store/state-machine.ts:6-7` — `superseded` is
  reachable only from `confirmed`). No rollback.
- **Evidence:** on `/tmp/tshaipau` this left an orphan `req.tshaipau.superseded-new.md`
  plus a dangling `supersedes` edge in `req.tshaipau.stress-probe.md`
  (cleaned up after the test).
- **Decision:** fix in v1.3. The handler's own contract says "the old spec must
  be confirmed — the core state machine is the single source of legality," but
  legality is only enforced *after* the writes.
- **Proposed fix:** pre-validate before the first write —
  `if (old.status !== "confirmed") throw new SpecStoreError(..., "invalid")`
  (or check `LEGAL_TRANSITIONS[old.status].includes("superseded")`). Add a TDD
  test: supersede an `under_review` spec → expect rejection **and** no new file,
  no new edge.

#### B2 — one malformed spec file makes the entire store unreadable  · severity: Medium-Low
- **Observed:** a spec file with broken YAML frontmatter or a missing `id` makes
  `SpecStore.ensureLoaded` throw an **uncaught** `SpecStoreError` (raw stack
  trace). Every read command (`review list`, `coverage`, …) then fails with
  exit 1. There is no skip-and-warn path.
- **Evidence:** `printf 'this is not: [valid: yaml\n' > req.broken.md` →
  `SpecStoreError: invalid spec file: … missing YAML frontmatter` (uncaught);
  same for a node missing `id`.
- **Decision (user, 2026-12-28):** adopt **skip-and-warn** — skip the bad file,
  continue loading the rest, and report a summary of skipped files at the end.
- **Proposed fix:** in `ensureLoaded`, catch per-file parse errors, collect them,
  skip the file, and surface a warning list (CLI: a `warning:` block + count;
  MCP: a `warnings` field in the response). Pair with R1 (clean error surface).

---

### Robustness / error handling

#### R1 — CLI surfaces raw stack traces for store errors  · severity: Low
- **Observed:** the MCP layer returns clean `{ message, code }` objects, but the
  CLI lets `SpecStoreError` escape as an uncaught throw with a full stack trace
  (see B2 evidence). The two surfaces are inconsistent.
- **Proposed fix:** a top-level CLI error handler that catches `SpecStoreError`
  (and known error classes), prints a one-line `error: <message>` with the
  `code`, and exits non-zero — no stack trace unless `--debug`.

#### R2 — no store repair / recovery path  · severity: Low
- **Observed:** `spwg doctor` diagnoses (legacy dirs, double-specs, missing
  facts) but cannot repair. B1 can leave a store with an orphan spec + dangling
  edge, and there is no `--fix` to clean it.
- **Proposed fix:** add `spwg doctor --fix` (or a dedicated `spwg store repair`)
  that removes orphan specs and dangling edges it can safely identify, with a
  dry-run preview first.

---

### API / UX consistency (matters most for agentic use)

#### A1 — three different store-access models across the 22 MCP tools  · severity: Medium
- **Observed:** the MCP surface mixes three conventions:
  1. **Implicit "current" store** — the 7 spec CRUD tools (`swg_spec_get`,
     `swg_spec_query`, `swg_spec_search`, `swg_spec_upsert`,
     `swg_spec_transition`, `swg_spec_link`, `swg_spec_note`) call
     `currentService()`, so they depend on a prior `swg_store_open`. Calling one
     without it errors ("no current store") or hits a stale store.
  2. **Explicit `root`** — the 10 analysis/review tools (`swg_scan`,
     `swg_coverage`, `swg_check_drift`, `swg_reverse_report`,
     `swg_verify_citations`, `swg_review_queue`, `swg_review_submit`,
     `swg_review_rework`, `swg_review_supersede`) open their own store from a
     required `root`.
  3. **Optional `root`** — the 4 pipeline/plan tools (`swg_pipeline_status`,
     `swg_pipeline_advance`, `swg_pipeline_record`, `swg_plan_coverage`) default
     to discovery.
  This split forces an agent to learn two mental models; the implicit model is
  the most surprising (stateful, order-dependent).
- **Proposed fix:** converge on one model. Preferred: every tool accepts an
  optional explicit `root` (defaulting to discovery), and the implicit
  `currentService()` path is kept only as a fallback. Document the convention.

#### A2 — inconsistent argument names  · severity: Low
- **Observed:** `root` (most tools) vs `storeRoot` (`swg_export_dossier` only)
  vs `id` (`swg_spec_get`/`swg_spec_link`/`swg_spec_transition`/`swg_spec_note`)
  vs `specId` (`swg_review_submit`/`swg_review_rework`/`swg_review_supersede`).
  This inconsistency caused several probe-pass errors before the right shape was
  found.
- **Proposed fix:** pick one name per concept — `root` for the store, `specId`
  for the spec — and apply it everywhere (with a deprecated alias if needed).

#### A3 — inconsistent CLI flag conventions  · severity: Low
- **Observed:** `spwg scan <dir> --out <path>` takes the project dir as a
  positional and uses `--out`, while other commands use `--store <root>`.
- **Proposed fix:** align `scan` (and any other outlier) with the `--store`
  convention, or document the exception clearly in `--help`.

---

### Version governance

#### V1 — MCP server hardcodes version `0.1.0`  · severity: Low
- **Observed:** `packages/spec-mcp/src/server.ts:97` —
  `new McpServer({ name: "superwagui", version: "0.1.0" })` — while
  `packages/spec-mcp/package.json` is `1.2.0`. The v1.2 WS7 version-governance
  pass unified the package versions but missed this hardcoded string, so the
  server self-reports the wrong version over the wire.
- **Proposed fix:** derive the version from `package.json` (single source), or
  add it to the WS7 version-sync check so it cannot drift again.

---

### Deferred testing

#### T1 — large-scale stress test  · severity: n/a (planning)
- **Decision (user, 2026-12-28):** add a larger-scale stress pass (10k+ facts,
  hundreds of specs, dossier/query performance) **after** B1/B2 are fixed, so
  the result reflects a robust baseline rather than the current defects.