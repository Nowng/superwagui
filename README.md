# superwagui

![superwagui](image/icon.png)

**superwagui** merges two MIT-licensed coding-agent tools into a single, enforced
development pipeline:

- **[superpowers](https://github.com/obra/superpowers)** — process discipline for
  coding agents: brainstorming → design → planning → TDD implementation → review
  → verification → finish.
- **[wagui](https://github.com/Nowng/wagui)** — spec-store truthfulness: EARS-style
  spec nodes mined from or written for code, with citation verification, lifecycle
  gating, and drift reports.

The idea is simple but strict: superpowers' process gates and wagui's spec store
under one orchestration pipeline that **refuses to advance** — and refuses to let
you claim "done" — when a gate fails. Tasks without `spec_ids`, broken citations,
or blocking drift stop the pipeline. Specs become the single source of truth;
code without specs is drift waiting to happen.

---

## Why superwagui (the idea)

Coding agents are fast, but they drift. They improvise around the plan, declare
victory without running the tests, and ship code that no longer matches the
requirements anyone agreed on. Two existing tools each solve half of this:

- **superpowers** gives the agent a *process* — a sequence of disciplined stages
  and the habit of verifying before claiming success. But it has no persistent
  record of *what* was agreed; the process can be followed while the result
  silently diverges from intent.
- **wagui** gives a *spec store* — requirements as structured, citable nodes with
  a lifecycle and evidence. But it does not by itself drive an agent through a
  development workflow.

superwagui combines them so that the process **and** the truthfulness are
enforced together. Every non-trivial change enters the pipeline at `CLARIFYING`,
binds to concrete spec nodes, is planned against those nodes, implemented with
test-driven development, and can only reach `DONE` when the evidence gates pass.
The agent cannot talk its way past a gate; only a recorded, auditable human
override can.

## Goals

superwagui set out to deliver, and now ships:

- **One enforced pipeline** — a fixed state machine (`IDLE → CLARIFYING → … →
  DONE`) whose illegal transitions are rejected by the orchestration API and CLI.
- **Evidence gates** — seven gates (design approval, specs bound, plan bound to
  specs, tests pass, review done, citations ok, no blocking drift) that block
  state transitions until satisfied.
- **Specs as the source of truth** — an integrated EARS-style spec store (the
  vendored wagui engine) with citation verification and drift detection.
- **A reverse path** — existing codebases can be scanned, mined, and seeded into
  the store so legacy behavior becomes citable specs that rejoin the forward
  lifecycle.
- **Multiple surfaces** — a `spwg` CLI, a built-in MCP server (23 `swg_*` tools),
  and a set of stage skills, so the same pipeline is reachable from any harness.
- **Zero-dependency bundles** — the CLI and MCP server ship as committed,
  dependency-free bundles (`bin/spwg.mjs`, `bin/spec-mcp.mjs`).
- **Multi-harness support** — first-class for `pi`, with templates for Claude
  Code and Cursor.

## How it works

Every non-trivial development request runs through a fixed pipeline. You cannot
skip stages, and completion is gated by evidence, not by assertion.

| State | What happens | Gate to leave |
|---|---|---|
| `IDLE` | fresh project | — |
| `CLARIFYING` | understand intent, explore options | — |
| `DESIGN_REVIEW` | human approves the design | `has_approved_design` |
| `SPEC_BINDING` | design → EARS spec nodes in the store | `specs_bound` |
| `PLANNING` | write tasks, each bound to `spec_ids` | `plan_has_spec_ids` |
| `READY_TO_IMPLEMENT` | isolate the workspace | — |
| `IMPLEMENTING` | test-driven development, one task at a time | — |
| `VERIFYING` | run the real verification | `tests_pass` |
| `REVIEWING` | code review | `review_done` |
| `FINISHING` | integrate the branch | `citations_ok` + `no_blocking_drift` |
| `DONE` | terminal — the pipeline is complete | — |

Enforcement is **dual-track**:

- **Hard track** — the orchestration API and CLI refuse illegal transitions and
  unmet gates with no side effects. "Done" claims must pass through `spwg verify`
  (tests + citations + drift) and the `DONE` gate.
- **Soft track** — the bootstrap skill and stage skills repeatedly instruct the
  agent to check state (`spwg status`), respect gates, and never assert success
  without a passing report.

You cannot physically be stopped from writing code, but you cannot *finish*
either: completion is gated.

## Features

- **Pipeline orchestration** — a typed state machine with seven evidence gates,
  auditable human overrides (`spwg override <gate> --by <who> --reason <text>`),
  and decision recording (`spwg record design|specs|plan|review`).
- **Spec store integration** — open, query, search, upsert, transition, link, and
  annotate EARS-style spec nodes; lifecycle gates enforced in the core.
- **Verification** — one command (`spwg verify`) runs the test suite, verifies
  spec citations against the code, and checks for blocking drift; each check
  returns actionable fix suggestions.
- **Reverse path** — scan a codebase for facts, mine them into EARS candidates,
  seed them into the store, and drive a review queue until they are confirmed and
  can rejoin the forward lifecycle. The scanner supports **24 languages**: C, C++,
  Go, Java, JavaScript, Kotlin, Python, Ruby, Rust, TypeScript, Bash, SQL, HTML,
  CSS, JSON, YAML, TOML, Markdown, Shell, PHP, Scala, Erlang, Elixir, and
  Dockerfile. Seven languages (C, C++, Go, JavaScript, Python, Rust, TypeScript)
  use tree-sitter grammars for structural precision when the optional native
  extras are installed; the rest use regex-based extraction.
- **Plan coverage** — `spwg plan coverage` reports which specs are covered by
  planned tasks and which tasks lack spec bindings.
- **Doctor & status** — `spwg doctor` diagnoses session, store, facts, gates, and
  the unknown-spec pool with actionable hints; `spwg status` reports the current
  state, legal next states, and why transitions are blocked.
- **Bootstrap injection** — a `pi` extension injects the `spwg-using-superwagui`
  bootstrap into every session so new requests enter `CLARIFYING` automatically.

## MCP tools

The built-in MCP server exposes **23 tools** under the `swg_*` namespace. Sixteen
are vendored from wagui (renamed `wg_*` → `swg_*` to avoid namespace collisions);
seven are superwagui extensions (marked ★). The server registers as
`superwagui__spec`; in `pi` its tools are reached through the `mcp__superwagui__spec`
proxy (e.g. `{ tool: "swg_store_open", root: "." }`).

**Store & specs**
- `swg_store_open` — open (or reuse) the spec store at a project root
- `swg_spec_get` — fetch a single spec node by id
- `swg_spec_query` — structured filter (status / type / nature / missing evidence)
- `swg_spec_search` — full-text / substring search over node content
- `swg_spec_upsert` — create or update a spec node (idempotent; gates enforced).
  Review history is store-owned: an incoming `review` array is ignored on update;
  manual review events are appended through the note interface (`swg_spec_note`).
- `swg_spec_transition` — move a spec node through the lifecycle state machine
- `swg_spec_link` — add or remove a typed edge between two spec nodes
- `swg_spec_note` — append a review note to a spec node
- `swg_repair` ★ — diagnose/repair malformed spec files the store skipped
  (`--fix` applies safe auto-repair)

**Verification & analysis**
- `swg_scan` — scan a codebase for facts
- `swg_verify_citations` — verify that spec citations resolve against the code
- `swg_check_drift` — detect blocking drift between specs and code
- `swg_coverage` — spec counts, unknown ids, and citation pass rate
- `swg_plan_coverage` ★ — which specs are covered by plan tasks
- `swg_reverse_report` — report on the reverse-mining pass

**Review**
- `swg_review_queue` — list the review queue
- `swg_review_submit` — submit a review decision
- `swg_review_rework` ★ — send a spec back for rework
- `swg_review_supersede` ★ — supersede a spec with a newer version
- `swg_export_dossier` — export a spec dossier

**Pipeline** ★
- `swg_pipeline_status` — read the pipeline state and failing gates
- `swg_pipeline_advance` — advance the pipeline (refuses illegal transitions)
- `swg_pipeline_record` — record a decision event that gates consume

## Prerequisites

Before installing superwagui, ensure your system meets these requirements:

### Required

- **Node.js ≥ 22.5** — the spec store index uses Node's builtin `node:sqlite` module. On older Node versions, the CLI falls back to a slower file-scan mode (not recommended for large projects).
- **[pi](https://github.com/badlogic/pi-mono)** (or a compatible MCP-capable harness) — superwagui is designed as a pi package. Claude Code and Cursor templates are provided in `extensions/`.

### Optional

- **pnpm** — only needed if you're building from source or installing dependencies manually. The pre-built bundles (`bin/spwg.mjs`, `bin/spec-mcp.mjs`) have zero runtime dependencies.
- **tree-sitter grammars** — required for `spwg scan` fact extraction (language-aware code analysis). Without them, `spwg scan` still works but uses simpler regex-based extraction. Install via `pnpm install` in the package directory.

### Verification

After installation, verify your setup:

```sh
spwg doctor    # checks Node version, spec store health, and common issues
spwg status    # shows pipeline state and any blocking gates
```

## Installation

### Automatic (recommended)

Install the package into your coding agent. `pi` clones the repository and
registers the package manifest — the bootstrap extension, the `spwg-*` skills,
the `spwg` CLI, and the `swg_*` MCP server:

```sh
# From GitHub
pi install git:github.com/Nowng/superwagui

# Or from a local checkout (same manifest, referenced in place)
pi install /path/to/superwagui
```

Repo-local development: run `pi` directly inside a clone and the extension is
auto-discovered via the package manifest:

```sh
cd /path/to/superwagui && pi
```

**Remove the upstream packages (recommended).** superwagui supersedes both
upstream tools — install **only** superwagui. If you previously installed
`superpowers` or `wagui`, remove them so exactly one workflow package remains:

```sh
pi list                            # see which packages are registered
pi uninstall <superpowers-source>  # e.g. git:github.com/obra/superpowers
pi uninstall <wagui-source>        # e.g. git:github.com/Nowng/wagui
```

Keeping the upstream packages installed alongside superwagui causes real
conflicts: competing skills (the model may pick an upstream variant and skip the
spec gates), two pipeline state machines (`.superwagui/` vs `.wagui/`), and LLM
confusion from overlapping instructions. After removal, start a fresh session and
confirm only `superwagui` remains in `pi list`.

### Manual

If you are not using `pi`, or want to wire the pieces yourself:

```sh
git clone https://github.com/Nowng/superwagui.git
cd superwagui
pnpm install
pnpm build:bundle          # builds bin/spwg.mjs and bin/spec-mcp.mjs (zero deps)
```

Then register the surfaces with your harness:

- **CLI** — add `bin/spwg.mjs` to your `PATH` (or alias `spwg="node /path/to/bin/spwg.mjs"`).
- **MCP server** — point your harness's MCP config at the stdio bundle:
  `node /path/to/superwagui/bin/spec-mcp.mjs`.
- **Skills & bootstrap** — copy `packages/skills/*/SKILL.md` into your harness's
  skill directory, or load them per your harness's conventions (see
  `extensions/claude-code/` and `extensions/cursor/` for templates).

## Troubleshooting

- **`spwg scan` fails / fact extraction unavailable.** `spwg scan` needs optional
  native extras (tree-sitter grammars). Run `pnpm install` once
  in the installed package directory (e.g.
  `~/.pi/agent/git/github.com/Nowng/superwagui/`). The CLI prints this hint itself
  when the grammars are missing; everything else works without them. The SQLite
  index uses Node's builtin `node:sqlite` (≥ 22.5) and falls back to a file scan
  when unavailable.
- **MCP server path is wrong after a non-default install.** The command path in
  `mcp.json` is pinned to the default install location
  (`~/.pi/agent/git/github.com/Nowng/superwagui/`). Installing via `npm:` or a
  custom `PI_CODING_AGENT_DIR` requires editing the path in the installed copy.
- **Plain `pi` (built-in MCP, no adapter) doesn't load the server.** Plain pi does
  not read package manifests for MCP servers; add it manually:
  `pi mcp add spec -- ~/.pi/agent/git/github.com/Nowng/superwagui/bin/spec-mcp.mjs`.
- **Bootstrap marker not injected.** Confirm the package is registered
  (`pi list`) and start a **fresh** session — the `superwagui:using-superwagui
  bootstrap` marker is injected at session start, not mid-session.
- **Pipeline stuck / illegal transition refused.** Run `spwg status` — it reports
  the current state, the legal next states, and exactly which gates are blocking.
  Fix the gate (or record a legitimate override); do not bypass it.

## Usage

The pipeline is driven through the CLI or the MCP tools; the skills tell the agent
when to use each. The everyday commands:

```sh
spwg status                         # state, legal next states, blocked reasons
spwg advance <STATE>                # advance (refuses illegal transitions / unmet gates)
spwg validate-specs <drafts.json>   # validate spec drafts before binding
spwg validate-plan <plan.json>      # validate plan↔spec bindings
spwg verify [--store <root>] [--test-cmd <cmd>]   # tests + citations + drift
spwg repair [--store <root>] [--fix]        # diagnose/repair malformed spec files
spwg plan coverage                  # which specs are covered by plan tasks
spwg record design|specs|plan|review ...          # record a decision event
spwg override <gate> --by <who> --reason <text>   # auditable human override
spwg doctor                         # diagnose session / store / facts / gates
```

The agent-facing entry point is the `spwg-using-superwagui` bootstrap skill: it
fires on any new development request, checks the state, and routes to the right
stage skill (`spwg-bind-design-to-specs`, `spwg-plan-with-specs`,
`spwg-verify-before-finish`, `spwg-reverse`, `spwg-pipeline-status`).

## Three development scenarios

### 1. A new feature in a greenfield project

> **You:** Add email signup to the marketing site.
>
> **Agent:** *bootstrap fires → `spwg status` reports `IDLE` → `spwg advance
> CLARIFYING`.* Using the **brainstorming** skill: who is the audience, what
> happens on submit, do we need double opt-in, where does the email go?
>
> **You:** Single opt-in, store it in our `contacts` table, send a welcome email.
>
> **Agent:** Design presented → you approve → the `DESIGN_REVIEW` gate passes
> (`has_approved_design`). **`spwg-bind-design-to-specs`** writes EARS nodes
> (e.g. "WHEN a visitor submits a valid email, THE SYSTEM SHALL store it in
> contacts") → `specs_bound`. **`spwg-plan-with-specs`** writes tasks, each with
> `spec_ids` → `plan_has_spec_ids`. **IMPLEMENTING** with test-driven development
> (RED → GREEN per task). **`spwg verify`** runs tests + citations + drift → all
> green. Review → finish → **`DONE`**.

### 2. Fixing a bug in an existing codebase

> **You:** Checkout fails intermittently for some users. Fix it.
>
> **Agent:** *new request → `CLARIFYING`.* Using **brainstorming**: reproduce the
> failure, narrow the trigger (a race in the payment retry path?), and confirm the
> intended behavior. Binds a regression spec, writes a failing test first
> (`IMPLEMENTING`), fixes until GREEN, then **`spwg verify`** — tests, citations,
> and drift must all pass before **`DONE`**. No "should be fixed now" without a
> passing report.

### 3. Reverse-engineering specs from legacy code

> **You:** We have an old payments module with no documentation. Reverse-engineer
> what it actually does into specs.
>
> **Agent:** Using the **spwg-reverse** skill: `swg_scan` mines facts from the
> code, the candidates are turned into EARS nodes and seeded into the store
> (`swg_spec_upsert`), then the review queue (`swg_review_queue`) drives them to
> `confirmed`. The citation gate rejects anything that cannot be verified against
> the code, so unconfirmed specs fall to the unknown pool and are reworked
> (`swg_review_supersede`). Once confirmed, the specs rejoin the forward
> lifecycle and become the source of truth for future changes.

## Documentation

- **Idea specs** — `docs/specs/00-README.md` … `docs/specs/12-MULTI-HARNESS.md`
  (the original design and workflow specification set)
- **Approved designs & plans** — `docs/superwagui/specs/` and `docs/superwagui/plans/`
- **Changelog** — `CHANGELOG.md`
- **Contributing** — `CONTRIBUTING.md` (iron rules, build/test conventions)
- **Attributions** — `NOTICE.md` and `licenses/`

## Relationship to the upstream tools

- **Vendor strategy.** Users install superwagui only — never superpowers or wagui
  separately. wagui's spec-store engine is vendored into `packages/spec-core/`
  and its MCP server into `packages/spec-mcp/`, where the sixteen tools are renamed
  `wg_*` → `swg_*` (e.g. `swg_store_open`, `swg_spec_upsert`,
  `swg_verify_citations`) to avoid namespace collisions; superpowers' process
  skills are vendored into `packages/skills/` under their original names. See
  `NOTICE.md` for full attributions.
- **The vendored wagui state machine and citation-verified gate are preserved
  exactly as upstream.** Superwagui has extended the store loader, index, scan,
  and repair modules (v1.6 B2, v1.8) — see CHANGELOG — but the core lifecycle
  guarantees (state machine, `confirmed` citation gate) remain byte-identical to
  upstream. Superwagui keeps its own orchestration-level pipeline state and spec
  maturity view on top.
- **Upstream reference trees are not committed.** If you need to cross-reference
  the originals during development, clone them under `repo/` (which is gitignored),
  e.g. `git clone git@github.com:Nowng/wagui.git repo/wagui`.

## License

MIT — see [LICENSE](LICENSE).

superwagui incorporates code and skills from two MIT-licensed upstream projects,
which are attributed in [NOTICE.md](NOTICE.md) and vendored under `licenses/`:

- **wagui** — Copyright (c) 2026 Nowng. Vendored as `packages/spec-core/` and
  `packages/spec-mcp/`. Source: <https://github.com/Nowng/wagui>
- **superpowers** — Copyright (c) 2025 Jesse Vincent. Vendored as process skills
  in `packages/skills/`. Source: <https://github.com/obra/superpowers>