# Cursor Integration Template (superwagui)

> Status: **Template** — not e2e-tested in this environment (see `docs/specs/12-MULTI-HARNESS.md` §12.3).

## Contents

| File | Purpose |
|------|------|
| `superwagui-rules.mdc` | rules template (frontmatter `alwaysApply: true`), injects the workflow rules throughout |
| `mcp.template.json` | MCP configuration template, `${workspaceFolder}` = repo root; points to the `spec-mcp` bin |

## Installation

1. Place `superwagui-rules.mdc` into the target project's `.cursor/rules/`.
2. Merge `mcpServers.superwagui` from `mcp.template.json` into `.cursor/mcp.json`.
3. **Build first**: the `spec-mcp` bin points to `dist/index.js`; the repo build must be complete before use.

## Limitations

- Cursor has no hard hook points such as SessionStart; enforcement comes from the rules description + MCP tools +
  the `spwg` state machine gates (the "simulation" tier of 06 §6.5), and rules can be disabled by the user.