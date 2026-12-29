# 05. Spec Store Integration

## 5.1 Positioning

The Spec Store is the **single source of truth** for superwagui.  
All design decisions, implementation tasks, and verification results must ultimately be traceable to nodes in the Store.

## 5.2 Data Model (follows and extends wagui)

### Core Concepts

- **Spec Node**: An identifiable spec unit (a feature, behavior, module contract, important invariant, etc.).
- **Citation**: A Spec's citation of the source code (file, range, content digest).
- **Digest**: A SHA256 (or equivalent) hash of the content, used to detect changes.
- **Lifecycle State**: The current state of a spec.
- **Edge / Link**: Relationships between Specs, or between a Spec and a Design/Plan.
- **Audit Event**: A log of all significant operations.

### Recommended Lifecycle States

> **Superseded by §5.8.0** — the states below were never written into the Spec Store; see
> §5.8.0 for the shipped lifecycle (`generated`/`under_review`/`confirmed`/`superseded`/`deleted`/`unknown`).

```
proposed       → just created from the design; no reliable citation yet
under_review   → entered review
confirmed      → confirmed; can serve as the basis for implementation
implemented    → has a corresponding implementation and the citation is valid
drifted        → inconsistency with the code has been detected
deprecated     → no longer applicable
rejected       → failed review
```

State transitions must leave an audit record.

### Supersede flow

Superseding a **confirmed** spec never edits it in place. `spwg review
supersede <id> --from <new-spec.md> --by <who>` opens a **new** spec from
`<new-spec.md>` (filed as `under_review`, still needing human confirmation) and
marks the old spec `superseded` (terminal, still auditable, linked by a
`supersedes` edge). A spec with a broken citation is rework (back to
`under_review`/`unknown`), not supersede. See `11-REVERSE-PATH.md` for the full
reverse-path review flow.

### Relationship Between Task and Spec

Every implementation task **must** hold:

```json
{
  "task_id": "T001",
  "spec_ids": ["auth.login.success", "auth.login.lockout"],
  "files": ["src/auth/login.ts"],
  "verification": ["unit tests pass", "citations valid"]
}
```

A task without `spec_ids` is considered invalid.

## 5.3 Binding Rules with the Pipeline

| Pipeline Phase | Spec Store Action |
|---------------|-----------------|
| CLARIFYING / DESIGN_REVIEW | May draft proposed specs first (optional) |
| SPEC_BINDING | **Must** create or update spec nodes, producing `spec_ids[]` |
| PLANNING | Every task binds `spec_ids` |
| IMPLEMENTING | Query specs during implementation; after completion the state may be updated to implemented |
| VERIFYING | **Must** run citation verify + drift check |
| FINISHING | **Must** confirm again that there is no unhandled drift |
| Reverse path | scan → generate specs → review → confirmed |

## 5.4 When Required MCP / Capabilities Must Be Used

> Tool names are written with wagui's original names `wg_*`; the equivalent tools in
> superwagui are `swg_*` (see §5.9 for the rename note).

- **SPEC_BINDING**:
  - `wg_store_open`
  - `wg_spec_upsert`
  - `wg_spec_link` (link the design or related specs)
  - `wg_scan` when necessary

- **IMPLEMENTING**:
  - `wg_spec_get` / `wg_spec_query`
  - Optional `wg-implement` flow

- **VERIFYING / FINISHING**:
  - `wg_verify_citations` (mandatory)
  - `wg_check_drift` (mandatory)
  - `wg_coverage` (recommended)

- **Reverse**:
  - `wg_scan`
  - `wg_reverse_report`
  - review-related tools

## 5.5 Citation and Drift Policy

### Citation

- For new features, during the SPEC_BINDING phase it is acceptable to not yet have complete citations (state `proposed`).
- After entering IMPLEMENTING, citations should be added as soon as possible.
- During VERIFYING, confirmed/implemented specs related to the current change should pass citation verification as much as possible.

### Drift

- When a drift check fails, the default behavior is to **block completion**.
- Allowed handling:
  1. Modify the code so it conforms to the spec again.
  2. Update the spec (and go through the appropriate review / transition).
  3. An explicit human override, written into the audit (must include the reason).

- The agent **must not** ignore drift without a record.

## 5.6 Recommended Mapping Between the Design Document and Specs

Every major behavior or component in the Design should correspond to at least one Spec Node.

Example mapping:

| Design Section | Recommended Spec Node |
|-------------|----------------|
| "After the user logs in successfully, a session should be created" | `auth.login.success` |
| "After N consecutive failures, the account should be locked" | `auth.login.lockout` |
| "API response format" | `api.response.envelope` |

Naming should use stable, readable ids (dot-separated or slash-separated are both fine, but must be consistent within the project).

## 5.7 Audit Requirements

The following events must be written to the audit trail:

- Spec creation / update / state transition
- Review decision (confirm / reject)
- Drift detected
- Drift fixed or overridden
- Task binding to spec_ids
- Final VERIFYING / FINISHING check results

## 5.8 Implementation Notes

### 5.8.0 Implementation note (approved 2026-12-26, approach C — based on the wagui source code)

> This section is a spec supplement; where it conflicts with the text above, this
> section prevails. Upstream references:
> `repo/wagui/packages/core/src/store/state-machine.ts`, `repo/wagui/packages/core/src/models/spec.ts`.

1. **The lifecycle follows wagui's actual state machine**: `generated / under_review / confirmed /
   superseded / deleted / unknown`. The `proposed / implemented /
   drifted / deprecated / rejected` in §5.2 of this document are **not written into the Spec
   Store**; drift is always a report
   (`wg_check_drift`), not a state. The "development-process perspective" maturity
   (`bound_from_design → cited_in_code → verified`) is tracked by the orchestration layer itself.
2. **Do not modify wagui core's state machine or the confirmed gate** (iron rule).
3. **Forward path rules** (design first, code added later):
   - SPEC_BINDING: specs enter the store with wagui's legal initial state (`generated` or
     `under_review`); sources may be empty or point to the design doc (if wagui allows
     non-code sources); passing the confirm gate is not required at this phase. Produces
     `spec_ids[]`.
   - PLANNING: tasks must (and may) reference spec_ids that are not yet `confirmed`;
     the `plan_has_spec_ids` gate only requires that the spec ids **exist in the store**.
   - After IMPLEMENTING: once the code exists, add the real code citation (path + line range +
     digest), then transition to `confirmed` via the wagui API; orchestration synchronously updates
     the development-perspective maturity.
   - VERIFYING / FINISHING: enforce `wg_verify_citations` + `wg_check_drift`; if the specs
     claimed as implemented by the current change cannot be `confirmed`, or drift has problems →
     block DONE; overrides must be written into the audit (who, when, why).
4. **Dual-track enforcement**: hard track = the orchestration/MCP API directly returns an error
   without side effects on illegal transitions or failed gates; soft track = skills and the
   SessionStart bootstrap prompts.
   Do not assume the agent can be physically blocked from writing code; the blocking point is at
   the "APIs that completion declarations and state advancement must pass through".
5. See `docs/superwagui/specs/2026-12-26-superwagui-design.md` for the full design.


1. Do not reinvent a store format incompatible with wagui; prefer compatibility with the existing SQLite + Markdown structure.
2. Orchestration should treat `spec_ids[]` as first-class data and pass it through plans, tasks, and verification reports.
3. When providing `spwg-pipeline-status`, it should be able to report a summary of the currently related spec states.
4. For changes with "no behavior change at all", marking `no-spec-needed` is allowed, but the reason must be stated explicitly and it must not be abused.

## 5.9 Phase 2.5 Fix Note (2026-12-26)

The strategy was revised from "relying on the external wagui MCP (the original Approach C proposal)" to **vendor + built-in MCP server**:

1. **Motivation**: wagui is not published to npm (`@wagui/core` and `@wagui/mcp` are both
   `private: true`), so dependency is not feasible; and the product positioning is that
   "users install only one set of superwagui and no longer install superpowers and wagui".
2. **Approach**: wagui core → `packages/spec-core/`; wagui mcp → `packages/spec-mcp/`,
   with 16 tools renamed `wg_*` → `swg_*` (to avoid naming collisions); superwagui has since added
   7 more `swg_*` extension tools — **23 total** (see root `README.md`); handler logic, the state
   machine, and the `confirmed` citation-verified gate are modified by **zero** (all iron rules
   in §5.8 of this document are preserved; the equivalent tools in superwagui for the
   `wg_verify_citations` / `wg_check_drift` mentioned above are
   `swg_verify_citations` / `swg_check_drift`).
3. **Licensing**: MIT vendoring is legal; see the root `NOTICE.md` for the declaration.
4. Execution plan: `docs/superwagui/plans/2026-12-26-phase-2.5-vendor-swg-mcp.md`.