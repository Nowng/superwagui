# NOTICE

superwagui bundles code and skills from two MIT-licensed upstream projects.
Vendoring decision: Phase 2.5 (see `docs/superwagui/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`)
— users install superwagui only, without installing superpowers or wagui separately.

## wagui

- Source: https://github.com/Nowng/wagui (reference tree: `repo/wagui`)
- License: MIT — Copyright (c) 2026 Nowng
- Vendored as:
  - `packages/spec-core/` ← `repo/wagui/packages/core` (spec store, state machine,
    citation/drift verification, facts scanning)
  - `packages/spec-mcp/` ← `repo/wagui/packages/mcp` (MCP server; tools renamed
    `wg_*` → `swg_*` to avoid namespace collisions, plus 7 superwagui extensions
    added and some handlers adapted in v1.6 A1/A2 — see CHANGELOG)
- The wagui core state machine and the `confirmed` citation-verified gate are
  NOT modified (byte-identical to upstream). Superwagui has extended the store
  loader, index, scan, and repair modules in `packages/spec-core/` (v1.6 B2,
  v1.8) — see CHANGELOG — while the core lifecycle guarantees remain upstream-
  identical.

## superpowers

- Source: https://github.com/obra/superpowers (reference tree: `repo/superpowers`)
- License: MIT — Copyright (c) 2025 Jesse Vincent
- Vendored as: `packages/skills/` (9 vendored process skills + 6 `spwg-*` pipeline
  skills; vendored ones kept under their original names: brainstorming,
  test-driven-development, systematic-debugging, etc.)

## Upstream licenses

Both upstream projects are MIT licensed; their full license texts are vendored
under `licenses/` (committed with the repo):

- wagui: `licenses/wagui-LICENSE`
- superpowers: `licenses/superpowers-LICENSE`

The reference trees under `repo/` (not committed) also retain the originals.

superwagui itself is MIT licensed (see `LICENSE`).