# NOTICE

superwagui bundles code and skills from two MIT-licensed upstream projects.
Vendoring decision: Phase 2.5 (see `docs/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`)
— users install superwagui only, without installing superpowers or wagui separately.

## wagui

- Source: https://github.com/nowng/wagui (reference tree: `repo/wagui`)
- License: MIT — Copyright (c) 2026 Nowng
- Vendored as:
  - `packages/spec-core/` ← `repo/wagui/packages/core` (spec store, state machine,
    citation/drift verification, facts scanning)
  - `packages/spec-mcp/` ← `repo/wagui/packages/mcp` (MCP server; tools renamed
    `wg_*` → `swg_*` to avoid namespace collisions; handler logic unchanged)
- The wagui core state machine and the `confirmed` citation-verified gate are
  NOT modified.

## superpowers

- Source: https://github.com/obra/superpowers (reference tree: `repo/superpowers`)
- License: MIT — Copyright (c) 2025 Jesse Vincent
- Vendored as: `packages/skills/` (15 process skills, kept under their original
  names: brainstorming, writing-plans, test-driven-development, etc.)

## Upstream licenses

Both upstream projects are MIT licensed; their full license texts are retained
in the reference trees under `repo/` (not committed) and upstream:

- wagui: `repo/wagui/LICENSE`
- superpowers: `repo/superpowers/LICENSE`

superwagui itself is MIT licensed (see `LICENSE`).