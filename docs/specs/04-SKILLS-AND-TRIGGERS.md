# 04. Skills and Triggers

## 4.1 Design Principles

1. **Maximize reuse**: Prefer using the existing superpowers and wagui skills / tools.
2. **Strengthen triggers**: Use Orchestration + hooks to make critical skills "must execute" instead of "recommended to execute".
3. **Explicit hand-off**: Connect skills with explicit input/output contracts (especially design → spec_ids → plan → tasks).

## 4.2 Skill Classification

### A. Process Skills (mainly from superpowers)

| Skill | Source | Role in superwagui | Enforcement |
|-------|------|------------------------|----------|
| brainstorming | superpowers | Stage 1: clarify requirements and produce the Design | Mandatory (new features / behavior changes) |
| writing-plans | superpowers | Stage 4: generate tasks with spec_ids | Mandatory |
| test-driven-development | superpowers | Stage 6 implementation discipline | Mandatory |
| subagent-driven-development | superpowers | One of the Stage 6 execution approaches | Strongly recommended |
| executing-plans | superpowers | Another Stage 6 execution approach | Optional |
| using-git-worktrees | superpowers | Isolate the workspace before implementation | Strongly recommended |
| requesting-code-review | superpowers | Stage 8 | Mandatory |
| receiving-code-review | superpowers | Handle review results | Recommended |
| finishing-a-development-branch | superpowers | Stage 9 | Mandatory |
| systematic-debugging | superpowers | Used when debugging | As needed |
| verification-before-completion | superpowers | Verification before completion | Recommended; integrated with VERIFYING |
| diagnosing-superpowers | superpowers | Diagnose process problems | As needed |
| using-superpowers | superpowers | Loaded at startup | Mandatory (SessionStart) |

### B. Spec Skills / Tools (mainly from wagui; built into superwagui since Phase 2.5, tool names `wg_*` → `swg_*`)

> Phase 2.5 fix: wagui is not published to npm and users install only one set of
> superwagui, so wagui core/mcp has been vendored into `packages/spec-core` and
> `packages/spec-mcp`; the equivalent names in superwagui for the `wg_*` MCP tools
> in the table below are `swg_*` (e.g., `swg_store_open`, `swg_spec_upsert`,
> `swg_verify_citations`), with exactly the same semantics and gate behavior.

| Capability | Type | Role in superwagui | Enforcement |
|------|------|------------------------|----------|
| wg-spec / related skill | skill | Entry point for spec-related operations | Mandatory in SPEC_BINDING after integration |
| wg-spike | skill | Exploratory work | As needed |
| wg-implement | skill | Implement according to specs | Recommended for Stage 6 |
| wg-reverse / wg-reverse-run | skill | Extract specs from code | Mandatory for the reverse path |
| wg_store_open | MCP | Open the Spec Store | Mandatory (when a store is needed) |
| wg_spec_get / query / search / upsert / transition / link / note | MCP | Spec CRUD and lifecycle | Per phase |
| wg_review_queue / wg_review_submit | MCP | Spec review | During Reverse or manual review |
| wg_verify_citations | MCP | Citation verification | Mandatory for VERIFYING / FINISHING |
| wg_check_drift | MCP | Drift detection | Mandatory for VERIFYING / FINISHING |
| wg_coverage | MCP | Coverage | Recommended |
| wg_scan | MCP | Scan facts | During Reverse or binding |
| wg_reverse_report | MCP | Report | As needed |
| wg_export_dossier | MCP | Export | As needed |

### C. New / Wrapper Skills (superwagui needs to implement)

These are the new skills or wrappers the integration layer must provide:

| New Skill Name (suggested) | Responsibility |
|-----------------------|------|
| `sw-using-superwagui` | Loaded at session start; declares that the superwagui process is in use and injects mandatory check rules |
| `sw-bind-design-to-specs` | Turns the approved Design into / links Spec Store nodes, outputting `spec_ids[]` |
| `sw-plan-with-specs` | Wraps writing-plans, forces every task to carry `spec_ids`, and verifies after output |
| `sw-verify-before-finish` | Uniformly runs tests + citation verify + drift check, as the gate for VERIFYING / FINISHING |
| `sw-pipeline-status` | Reports the current pipeline status, gates passed, and blocking reasons |
| `sw-fast-path` | Handles the allowed small-change fast path and forces recording the reason |
| `sw-reverse` | Runs reverse engineering on an existing codebase: scan → mine → seed → review, turning the current code into a managed spec |

## 4.3 Trigger Rules (Triggers)

### SessionStart / at startup

**Must**:
1. Load `sw-using-superwagui` (or an equivalent bootstrap).
2. Load the spirit of superpowers' `using-superpowers` (check related skills).
3. If a Spec Store is detected in the project, automatically `wg_store_open` or prompt to open it.

### When the user makes a new development request

**Must**:
1. Call `sw-pipeline-status` (or internal equivalent logic) to determine the current state.
2. If the state is IDLE or there is no valid Design → force entry into brainstorming.
3. Do not start writing large amounts of production code directly.

### After the Design is approved

**Must**:
1. Trigger `sw-bind-design-to-specs`.
2. Only after successfully obtaining `spec_ids[]` may writing-plans be entered.

### After the Plan is generated

**Must**:
1. Check whether every task has a non-empty `spec_ids`.
2. If any are missing → refuse to enter READY_TO_IMPLEMENT and require the plan to be fixed.

### When entering implementation

**Must**:
1. (Strongly recommended) Use using-git-worktrees.
2. Enable test-driven-development.
3. At the start of each task, the agent should be able to state the corresponding spec_ids.

### Before wrap-up / merge

**Must**:
1. Run `sw-verify-before-finish`.
2. Only if it passes (or with a legitimate override) may the final completion action of finishing-a-development-branch be called.

## 4.4 Enforcement Level Definitions

- **Mandatory**: If not executed, Orchestration should block entry into the next phase and clearly state the reason.
- **Strongly recommended**: Executed by default; if skipped, a reason must be left.
- **Recommended**: Usage is encouraged, but it does not block the main flow.
- **As needed**: Use depending on the situation.

## 4.5 Skill Input/Output Contracts (the key ones)

### sw-bind-design-to-specs

**Inputs**:
- The approved Design Document content or path
- Spec Store root (optional, has a default)

**Outputs**:
- `spec_ids: string[]`
- A short summary and status of each spec
- If it fails: an explicit error and a suggested fix

### sw-plan-with-specs

**Inputs**:
- Design
- `spec_ids[]`

**Outputs**:
- Plan (tasks array)
- Every task includes `spec_ids`
- A verification report (whether all tasks have valid spec_ids)

### sw-verify-before-finish

**Inputs**:
- The current branch / worktree
- Related `spec_ids[]` (or derived from the store)

**Outputs**:
- tests results
- citation verification results
- drift results
- Overall pass / fail
- If fail: an actionable fix list

### sw-reverse

**Inputs**:
- Target codebase path (scan root)
- Spec Store root (or a default location)
- candidate JSON (or EARS candidates produced by mining)

**Outputs**:
- specs seeded into the store (citations verified → `under_review`; failed → `unknown`)
- review queue results (confirm / reject, including the reviewer identity)
- coverage / dossier reports (optional)

**Failure behavior**:
- Invalid candidates: exit 1 and list the errors; do not write to the store
- Candidates whose citation verification failed: seed as `unknown`; they must not be confirmed directly (rework is required first)

## 4.6 Instructions for Implementation

1. First implement the pipeline states and gates that Orchestration can recognize.
2. Then implement `sw-using-superwagui`, `sw-bind-design-to-specs`, `sw-plan-with-specs`, `sw-verify-before-finish`, and `sw-pipeline-status`.
3. Connect the existing superpowers and wagui skills/tools to these wrappers.
4. Every mandatory trigger point must have a test or at least a reproducible verification method.