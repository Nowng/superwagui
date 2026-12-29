# 07. Directory Structure

## 7.1 Repository structure (actual layout, updated at the 2026-12-26 review N2)

```
superwagui/
├── README.md
├── LICENSE                          # MIT
├── NOTICE.md                        # Upstream attribution notice (superpowers / wagui)
├── CHANGELOG.md
├── BACKLOG.md
├── CONTRIBUTING.md
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── vitest.config.ts
├── mcp.json                         # spec-mcp server registration template
│
├── bin/                             # spwg.mjs (CLI), spec-mcp.mjs (MCP server), queries/
├── image/                           # docs images
├── licenses/                        # upstream MIT license texts
│
├── docs/
│   ├── perf/                        # Performance baseline (baseline.json)
│   ├── specs/                       # Numbered spec documents 00-12
│   └── superwagui/
│       ├── plans/                   # Implementation plans per phase (historical record)
│       └── specs/                   # Design docs (v1.0/v1.1/v1.2/v1.8)
│
├── packages/
│   ├── core/                        # Shared types (TaskBinding, etc.)
│   ├── app-service/                 # Application service layer: pipeline semantics (v1.1 WS1)
│   ├── spec-core/                   # wagui core vendored: spec store, EARS, citations
│   ├── orchestration/               # spwg CLI thin shell: parsing, exit codes, output
│   ├── spec-mcp/                    # wagui mcp vendored: swg_* tools
│   └── skills/                      # spwg-* wrapper skills + vendored superpowers skills
│
├── extensions/                      # Extensions for each harness
│   ├── pi/                          # index.ts (session_start injection)
│   ├── claude-code/                 # session-start.mjs + settings template
│   └── cursor/                      # superwagui-rules.mdc + mcp template
│
├── extractors/                      # Extractor manifests for non-tree-sitter languages
│
├── examples/
│   ├── counter-service/             # forward lifecycle demo fixture
│   └── reverse-demo/                # reverse path demo fixture
│
├── scripts/                         # Phase demos + perf scripts
│
└── tests/
    ├── orchestration/               # State machine, gates, pipeline, CLI
    ├── app-service/                 # PipelineService tests
    └── extensions/                  # Harness template tests
```

> `repo/` (the upstream superpowers/wagui reference tree) is not committed to git;
> the `vendor/`, `hooks/`, and `packages/mcp/` from the early proposal were not adopted
> (see 7.2 for the decision and the actual layout).

## 7.2 Integration strategy options (choose one when implementing and document it)

### Option A: Dependency-based (recommended initially)
- Introduce `superpowers` and `wagui` via git submodule or npm/pnpm dependency.
- superwagui only implements orchestration and the wrapper skills.
- Pros: easier to upgrade upstream.
- Cons: version alignment and API changes need tracking.

### Option B: Vendoring (copy in)
- Copy the needed skills / packages into `vendor/` or merge them directly.
- Pros: fully controllable.
- Cons: high cost of subsequent synchronization.

**Decision (revised in Phase 2.5, 2026-12-26): adopt Option B (Vendoring)**.
Rationale: wagui is not published on npm (`@wagui/core` and `@wagui/mcp` are both
`private: true`), so the dependency-based approach is not feasible; and the product
positioning is "the user installs only one set of superwagui, no longer installing
superpowers and wagui". Execution approach:
- wagui core → `packages/spec-core/` (@superwagui/spec-core)
- wagui mcp → `packages/spec-mcp/` (@superwagui/spec-mcp); 16 tools renamed
  `wg_*` → `swg_*`, with zero changes to handler logic and the core state machine/confirmed gate
  (at vendoring time; v1.6 A1/A2 later adapted some handlers — see `NOTICE.md`)
- superpowers' 15 skills → `packages/skills/` (original names kept; 9 superpowers-derived skills remain after v1.1 pruning, plus 6 `spwg-*` pipeline skills added by superwagui)
- See the root `NOTICE.md` for attribution; see `docs/superwagui/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md` for details

(The original proposal "use Option A for MVP" has been superseded by the decision above.)

## 7.3 Key file responsibilities

| Path | Responsibility |
|------|------|
| `packages/app-service/src/state-machine.ts` | Defines the pipeline states and legal transitions |
| `packages/app-service/src/gates.ts` | Implements all mandatory gates |
| `packages/app-service/src/pipeline-service.ts` | PipelineService: shared session/advance/override/status semantics (v1.1 WS1) |
| `packages/skills/spwg-*/SKILL.md` | Complete instructions for each wrapper skill |
| `extensions/pi/` | pi registration and MCP mounting |
| `extensions/pi/index.ts` | pi's SessionStart injection (session_start hook) |
| `tests/orchestration/` | Unit tests for the state machine and gates |

## 7.4 Skill file format

Each skill directory contains at least:

```
spwg-bind-design-to-specs/
├── SKILL.md              # Main instructions (read by the model)
└── references/           # Optional reference material
```

`SKILL.md` must include:
- When it triggers
- Inputs
- Outputs
- What to do on failure
- How it connects to the surrounding stages

## 7.5 Configuration file recommendation

Provide project-level configuration (for example, `superwagui.config.json`):

```json
{
  "specStoreRoot": ".superwagui/store",
  "strictMode": true,
  "requireSpecIdsOnTasks": true,
  "blockOnDrift": true,
  "harness": "pi"
}
```

When `strictMode: true`, all mandatory gates are in effect.

> Decision (review N2): the actual runtime config is `.superwagui/session.json`
> (PipelineSnapshot, maintained by `spwg record` / `spwg advance` / `spwg verify`);
> `superwagui.config.json` was not adopted, and the JSON above is only the initial proposal.

## 7.6 Structural constraints for coding agents

1. New skills must be placed under `packages/skills/`, and this document or the corresponding index must be updated.
2. Core state machine logic must not be scattered across multiple skills' prompts; the state machine should be centralized in the `app-service` package (`packages/app-service/src/state-machine.ts`).
3. Interface changes with wagui / superpowers must have corresponding tests or at least a documentation note.
