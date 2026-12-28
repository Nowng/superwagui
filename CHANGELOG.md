# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.8.0] - 2026-12-28

Performance and robustness workstreams (WS1–WS6) plus the migration off
`better-sqlite3` to Node's builtin `node:sqlite`.

### Added

- **Actionable spec coverage ranking (WS4).** `spwg plan coverage` now ranks
  uncovered specs by citation density and flags orphan specs (no inbound edges),
  so planners can prioritize the highest-impact gaps first.
- **Lifecycle documentation (WS5).** Added `docs/superwagui/lifecycle.md`
  documenting the spec maturity states and their transitions.
- **Safe frontmatter normalization in repair (WS6).** `spwg repair --fix` now
  normalizes malformed YAML frontmatter (derives missing ids, fixes indentation)
  before reloading the store.

### Changed

- **Unified `--store` project root (WS1).** All pipeline commands (`advance`,
  `verify`, `record`, etc.) now honor `--store` consistently, so the gate checks
  the same store the session was resolved against.
- **Migrated to builtin `node:sqlite`.** Dropped the `better-sqlite3` dependency
  in favor of Node's builtin `node:sqlite` (≥ 22.5). The spec index uses a lazy
  loader and falls back to a file scan when the builtin is unavailable.

### Performance

- **Spec index reuse with lazy-load (WS2).** The `index.db` SQLite cache is now
  reused across commands with a freshness guard; cold-start is 61×–239× faster
  on large stores.
- **Repair fast path (WS3).** `spwg repair` now uses a fingerprint + cache to
  skip unchanged spec files, making repeat repairs near-instant.
- **Streaming `scanRepo` (WS3).** Fact scanning now streams results to disk
  instead of holding everything in memory, reducing peak memory on large repos.

### Fixed

- **`repair --fix` builds the SQLite index on a clean store.** After applying
  auto-repairs, the index is rebuilt so subsequent commands see the fixed specs.

## [1.6.0] - 2026-12-28

Stress-test backlog burn-down (B1/B2/A1/A2/A3/V1 from `BACKLOG.md`) plus the
release-version governance that moves the whole repo off 1.2.0.

### Added

- **Skip-and-warn spec store loader (B2-i).** Malformed spec files no longer
  abort `SpecStore` loading — each is skipped and recorded as a
  `{ path, reason }` warning exposed via a new `SpecStore.loadWarnings`
  getter, so one bad file can't take the whole store down.
- **`spwg repair` CLI and `swg_repair` MCP tool (B2-iii).** Diagnoses the
  malformed files the store skipped; read-only by default, `--fix` applies the
  safe auto-repair (derive a missing/empty spec id from the filename) and
  reloads. Mirrors the shared `repairSpecStore` helper.
- **Pipeline `advance` store-health gate (B2-ii).** `advance` is blocked while
  the store has files that failed to load, printing each warning and pointing
  at `spwg repair` — a corrupted store can no longer pass the pipeline gate
  silently.
- **Atomic supersede (B1).** `SpecService.supersede(oldId, newNode, newBody,
  { by, note })` validates the legal transition *before* writing anything, so a
  rejected supersede leaves the store untouched; `spwg review supersede` and
  `swg_review_supersede` now route through it.
- **Single-source versioning (V1).** `SUPERWAGUI_VERSION` lives in
  `@superwagui/core`; `scripts/check-version.mjs` (`pnpm version:check`)
  enforces that every package matches it and that versions follow the allowed
  scheme (major ∈ {1,2,3,5…10}, minor ∈ {1,2,6,8}) with carry-and-reset bumps
  (1.2 → 1.6, 1.8 → 2.1).

### Changed

- **`swg_store_open` is a read-only health check (A1).** It reports
  `specCount`, `sourceRoot`, `sourceRootWasDefaulted`, `sourceRootOrigin`, and
  `loadWarnings` without mutating store state or returning a hidden `current`;
  `create: true` still bootstraps the skeleton explicitly.
- **MCP parameter renames (A2).** The ambiguous `id` parameter is now `specId`
  on `swg_spec_get`, `swg_spec_link`, `swg_spec_transition`, and
  `swg_spec_note`; `swg_scan` takes `sourceRoot` instead of `root`.
- **`spwg scan --help` documents its positional convention (A3).** `<repo>` is
  a required positional argument — scan is the one command that takes its
  target via a positional rather than `--store`.

## [1.2.0] - 2026-12-27

Naming unification, store-path ergonomics, and output polish (workstreams
WS1–WS7 of `docs/superwagui/specs/2026-12-27-v1.2-design.md`).

### Added

- `spwg review list --json` prints the review queue as a JSON array
  (`[{ id, status, title }, …]`; `[]` for an empty queue) — the first
  machine-readable surface of the CLI (WS5 / OBS-D).
- `spwg verify` annotations: each failed check now shows the active override
  inline (`(override active: by=<who> reason=<reason>)`) and the summary
  gains an `N override(s) active` line, so overrides are visible instead of
  silent. Verify remains purely diagnostic — it never consumes overrides
  (WS4 / OBS-A).
- FAIL suggestions for the citations and drift checks now also name the
  CLI repair path (`spwg review rework <id>`, `spwg review supersede <id>
  --from <new-spec.md>`) (WS4 / OBS-B).
- `spwg doctor` warns about legacy residues at the diagnosed project root:
  a `.wagui/` directory (pre-superwagui wagui state) and `.superwagui/specs/specs/`
  (double-specs from the pre-1.2 default store path), each with the exact
  migration command printed. Detection is warn-only; nothing is moved
  automatically (WS6 / OBS-E).
- Supersede flow documented: `docs/specs/11-REVERSE-PATH.md` §11.3 gains a
  `supersede` bullet and the `spwg-reverse` skill gains core-discipline
  rule 4 — a confirmed spec that no longer applies retires to `superseded`
  (terminal, linked by a `supersedes` edge) with its replacement landing
  `under_review`; a spec with a broken citation is rework, never supersede
  (WS6 / OBS-E).
- This changelog, linked from the README (WS7).

### Changed

- **Breaking (WS1):** the CLI is renamed `sw` → `spwg` everywhere — package
  bin, committed bundle (`bin/spwg.mjs` replaces `bin/sw.mjs`), help and
  usage text, docs, and tests. Hard cut: no `sw` alias is provided.
- **Breaking (WS3):** `SpecStore.open()` now treats its argument as the
  project root and resolves `<root>/.superwagui/specs` itself, and it no
  longer auto-creates the directory (a missing store is a validation
  error). CLI and MCP surfaces default to the discovered project root via
  walk-up discovery (`discoverProjectRoot()`), so commands work from any
  subdirectory of a workspace.
- **Breaking (WS3):** the store default path convention is unified — every
  surface (CLI, MCP tools, extension bootstrap) uses
  `<projectRoot>/.superwagui/specs`, fixing the old `specs/specs`
  double-nesting. Legacy stores are detected by `spwg doctor` with a
  migration hint.
- `spwg dossier` / `swg_export_dossier` write the markdown flat into the
  output directory (`index.md` plus `modules/`) alongside `index.html`;
  the intermediate `dossier/` subdirectory is gone (WS5 / OBS-C).
- Directory naming unified (WS2): `docs/superpowers/` → `docs/superwagui/`,
  `.superpowers/` merged into `.superwagui/`, all references swept across
  docs, skills, and source.
- All package versions unified to 1.2.0 (WS7).

### Removed

- The `sw` command name, `bin/sw.mjs`, and the `sw-*` skill directories
  (superseded by `spwg`, `bin/spwg.mjs`, and `spwg-*`; WS1).
- `docs/superpowers/` (moved to `docs/superwagui/`, WS2) and `.superpowers/`
  (merged into `.superwagui/`, WS2).

## [1.1.0] - 2026-12-27

Service-layer release (v1.1 design, workstreams WS0–WS6). Introduced
`packages/app-service` with `SpecService` and `PipelineService` as the
single shared implementation behind both the CLI and the built-in `swg_*`
MCP server, eliminating per-surface duplication (the OBS-9 drift class).
Highlights: retired the fastpath spec-source path; guided supersede;
pipeline lifecycle tools (`swg_pipeline_status`, `swg_pipeline_advance`,
`swg_pipeline_record`); per-call store root pinning; plan coverage
reporting (`sw plan coverage` + `swg_plan_coverage`); clarified
`swg_spec_query` vs `swg_spec_search`; the bootstrap now injects the
pipeline-state pointer only inside superwagui workspaces. Validated
end-to-end by a full stress run against a 1038-fact repository.

## [1.0.0] - 2026-12-26

Initial release: the enforced development pipeline integrating superpowers
(process discipline) and wagui (spec-store truthfulness) under one
orchestration that refuses to advance — or to claim "done" — when a gate
fails. Core pipeline state machine with seven gates and override support,
guarded `advance` with audit log and session persistence, the vendored
wagui spec-store engine (`packages/spec-core`) and built-in `swg_*` MCP
server (`packages/spec-mcp`), spec-binding validation (`validate-specs` /
`validate-plan`, plan gate), verification gates, bootstrap and automated
triggers, an end-to-end demo, the reverse path (code → specs mining), and
multi-harness support (pi + Claude Code). Phases 0–7 of
`docs/superwagui/specs/2026-12-26-superwagui-design.md`.