# 12 — Multi-Harness Support (Multi-Harness)

> Spec sources: `06-AUTOMATION-AND-HOOKS.md` §6.5, `02-ARCHITECTURE.md` §2.6 (priority pi → Claude Code),
> `07-DIRECTORY-STRUCTURE.md` §7.1 (extensions/). This document is the delivery spec for Phase 7 T4.

## 12.1 Support matrix

| Harness | Integration method | Bootstrap injection | Source of enforcement | Status |
|---------|----------|----------------|------------|------|
| **pi** | `extensions/pi/index.ts` (extension + skills registration + MCP server registration) | `context` handler returns bootstrap (does not write to session history; re-arms on session_start/session_compact) | pi extension API + orchestration state machine gate | ✅ Implemented (Phase 4) |
| **Claude Code** | `extensions/claude-code/`: SessionStart hook template (`settings.template.json` + `session-start.mjs`) | SessionStart hook stdout injects context | hook injection + skill description + orchestration state machine | 📄 Template (not e2e tested in this environment) |
| **Cursor** | `extensions/cursor/`: rules template (`.mdc`) + MCP config template (`mcp.template.json`) | rules `alwaysApply: true` injects throughout | rules description + MCP tools + orchestration state machine | 📄 Template (not e2e tested in this environment) |
| **Other / generic** | `packages/skills/spwg-*/SKILL.md` + `spwg` CLI | loaded by the harness's skill/rules mechanism | skill description + orchestration state machine (weakest) | ✅ Docs and CLI ready |

## 12.2 Details per harness

### pi (full support)
- extension: `extensions/pi/index.ts`, re-arms on `session_start`/`session_compact`; the `context` handler injects
  the content of `packages/skills/spwg-using-superwagui/SKILL.md` (frontmatter stripped).
- MCP: `packages/spec-mcp/` (bin: `superwagui-mcp` → `dist/index.js`), 23 tools (16 vendored from wagui + 7 superwagui extensions).
- Tests: `tests/extensions/pi-extension.test.ts`.

### Claude Code (template)
- `extensions/claude-code/settings.template.json`: the SessionStart hook points to `session-start.mjs`;
  the path represents the project root via `${CLAUDE_PROJECT_DIR}`. Installation: merge the `hooks` section into the
  target project's `.claude/settings.json` (or `~/.claude/settings.json` for global).
- `extensions/claude-code/session-start.mjs`: zero-dependency node script; derives the repo root from the
  script location (or override via the `SUPERWAGUI_ROOT` environment variable), reads the `spwg-using-superwagui`
  SKILL.md (frontmatter stripped) and outputs it to stdout (the SessionStart hook's stdout becomes context). When the
  file is not found, it prints a warning line and exits 0 (does not block session startup).
- Limitation: for hook points other than SessionStart (user_message, before_write, etc.), Claude Code has no
  corresponding strong hooks; per 06 §6.5 this is simulated with skill description + state machine, and this template
  does not implement it.

### Cursor (template)
- `extensions/cursor/superwagui-rules.mdc`: rules template, frontmatter `alwaysApply: true`;
  installation: place into the target project's `.cursor/rules/`. The content requires the agent to follow the spwg
  workflow (specs first, verify before finishing).
- `extensions/cursor/mcp.template.json`: MCP config template; `${workspaceFolder}` points to the repo root;
  installation: merge into `.cursor/mcp.json`. Note that `spec-mcp`'s bin points to `dist/`, so you must build first
  before use (`pnpm build` (repo root) or `pnpm --filter @superwagui/spec-mcp build`).
- Limitation: Cursor has no strong hook points like SessionStart; enforcement comes from rules + MCP tools + the
  state machine, which is the "simulation" level of 06 §6.5.

## 12.3 Limitations (explicit in 06 §6.5)

1. **Templates not e2e tested**: the actual hook/rules behavior of Claude Code and Cursor cannot be verified in this
   environment; the deliverable only guarantees "files exist, JSON is valid, hook script output is legal" (see
   `tests/extensions/templates.test.ts`).
2. **Harnesses without strong hooks only have simulated enforcement**: skill/rules descriptions can be ignored; the
   final line of defense is always the orchestration state machine gate (`spwg advance`/`spwg verify`) and CI.
3. **MCP requires build artifacts**: the spec-mcp bin points to `dist/index.js`, so the template's consumer must
   build first.
4. **Single source for bootstrap content**: what all harnesses inject is the same
   `packages/skills/spwg-using-superwagui/SKILL.md`, to avoid behavior divergence.