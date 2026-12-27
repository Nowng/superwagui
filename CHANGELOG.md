# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
reporting (`spwg plan coverage` + `swg_plan_coverage`); clarified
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