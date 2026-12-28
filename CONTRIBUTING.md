# Contributing to superwagui

Thanks for your interest! superwagui integrates two MIT-licensed tools
([superpowers](https://github.com/obra/superpowers) and
[wagui](https://github.com/Nowng/wagui)) into one enforced,
spec-driven development pipeline. This guide covers how to set up the repo,
run tests, and contribute changes that respect the project's iron rules.

## Ground rules (read first)

1. **Specs before code.** New development requests go through the pipeline
   described in `docs/specs/03-CORE-WORKFLOW.md`. Start at `docs/specs/00-README.md`.
2. **The vendored wagui state machine and citation-verified gate are preserved
   exactly as upstream.** The state machine and the `confirmed` citation-verified
   gate in `packages/spec-core/` are byte-identical to upstream (iron rule from
   the Approach C design decision). Superwagui has extended the store loader,
   index, scan, and repair modules (v1.6 B2, v1.8) — see CHANGELOG — but the
   core lifecycle guarantees remain untouched. Extend around them in
   `packages/orchestration/` instead.
3. **`repo/` is not committed.** Upstream reference trees (superpowers, wagui)
   live under `repo/` for reading only; they are gitignored.
4. **Gates are real.** Do not add code paths that bypass gate enforcement or
   silently skip verification.

## Setup

```bash
pnpm install        # Node ≥ 22.5 (22.19+ recommended; the SQLite index falls
                    # back to file-scan below that)
```

The repo is a pnpm workspace:

| Path | Role |
|------|------|
| `packages/core` | Pipeline types (states, gates, context) |
| `packages/orchestration` | `spwg` CLI, reverse-seed |
| `packages/app-service` | Shared service layer: pipeline, state machine, gates, verification, spec services |
| `packages/spec-core` | Vendored wagui spec store (state machine + citation gate upstream-identical; store/index/scan/repair extended by superwagui) |
| `packages/spec-mcp` | Vendored wagui MCP server, tools renamed `wg_*` → `swg_*`, plus 7 superwagui extensions (23 total) |
| `packages/skills` | Vendored + superwagui process skills (`spwg-*`) |
| `extensions/` | Harness integrations (pi extension, Claude Code / Cursor templates) |
| `docs/specs/` | The specification document set (start at `00-README.md`) |
| `docs/superwagui/plans/` | Per-phase implementation plans |
| `examples/`, `scripts/` | Demo workspaces and benchmark scripts |
| `tests/` | Vitest suites mirroring the packages |

## Common commands

```bash
pnpm test                          # full vitest suite
npx vitest run tests/orchestration # one suite
npx vitest run tests/orchestration/cli.test.ts -t 'doctor'   # one test
pnpm typecheck                     # all projects, strict
pnpm build:bundle                  # rebuild bin/spwg.mjs + bin/spec-mcp.mjs + bin/queries (see note below)
npx tsx packages/orchestration/src/cli.ts <args>               # run the spwg CLI from source
```

Note: the bundled CLI (`bin/spwg.mjs`) and MCP server (`bin/spec-mcp.mjs`, built
by `scripts/build-bundle.mjs`) are **committed on purpose** — `pi install git:...`
clones the repo and runs them without `npm install`. After any change to the CLI,
the MCP server, or `packages/spec-core` source, run `pnpm build:bundle` and
commit the regenerated `bin/`. Native dependencies (tree-sitter grammars) are
optional at runtime: `spwg scan` degrades with descriptive errors when absent.
The SQLite index uses Node's builtin `node:sqlite` (≥ 22.5) and falls back to a
file scan when unavailable.

Note: tests import `@superwagui/spec-core` through the workspace symlink,
which resolves to its **built `dist/`** — after changing `packages/spec-core`
sources, rebuild it before running affected tests.

## Development workflow

1. Phases proceed one at a time; each phase gets a plan
   (`docs/superwagui/plans/YYYY-MM-DD-phase-N-*.md`) committed first, then a branch
   (e.g. `phase-7-multi-harness-polish`), then task-by-task commits.
2. Every task ends green: `pnpm test` + `pnpm typecheck` before committing.
3. Acceptance criteria live in `docs/specs/09-ACCEPTANCE-CRITERIA.md`; check
   items off **with evidence lines** (file:line, test names, run outputs) when
   a phase completes.
4. Commit messages follow conventional prefixes: `feat(...)`, `fix(...)`,
   `test(...)`, `docs(...)`, `perf(...)`, `chore(...)`.
5. End-to-end demos live in `scripts/phaseN-demo.mjs` (run via `node`);
   they double as executable documentation — keep their step comments current.

## Tests

- Vitest, ESM, TypeScript; suites under `tests/` mirror package boundaries.
- CLI tests spawn the real CLI through tsx (`runCli`/`runCliFull` helpers in
  `tests/orchestration/cli.test.ts`) — assert on stdout/stderr strings and exit
  codes, not internals.
- Store tests use `mkdtempSync` workspaces; never touch the developer's real
  stores.

## License

By contributing, you agree that your contributions are licensed under the
project's MIT License. See `LICENSE` and `NOTICE.md` for upstream attributions.