# Claude Code Integration Template (superwagui)

> Status: **Template** — not e2e-tested in this environment (see `docs/specs/12-MULTI-HARNESS.md` §12.3).

## Contents

| File | Purpose |
|------|------|
| `settings.template.json` | SessionStart hook configuration template (`${CLAUDE_PROJECT_DIR}` = project root) |
| `session-start.mjs` | hook script: prints the `spwg-using-superwagui` bootstrap to stdout; zero dependencies, never exits non-zero |

## Installation

1. Merge the `hooks` section of `settings.template.json` into the target project's `.claude/settings.json`
   (or the user-global `~/.claude/settings.json`).
2. Make sure `${CLAUDE_PROJECT_DIR}` points to the repo root containing `extensions/claude-code/session-start.mjs`;
   if superwagui lives elsewhere, set the `SUPERWAGUI_ROOT` environment variable.
3. Start a new session: SessionStart injects the bootstrap into context.

## Verification (within this repo)

```bash
node extensions/claude-code/session-start.mjs   # should print the bootstrap body
```

Automated tests: `tests/extensions/templates.test.ts` (valid JSON, valid script output).

## Limitations

- Only the single SessionStart hook point; Claude Code has no hard `before_write` / `before_finish` hooks,
  so enforcement relies on the bootstrap rules + the `spwg` CLI state machine gates (06 §6.5).