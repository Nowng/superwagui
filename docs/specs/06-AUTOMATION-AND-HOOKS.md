# 06. Automation and Hooks

## 6.1 Goal

Minimize the proportion of cases where "a human has to remind the agent to use a skill."
The key means are: **SessionStart injection + state machine gates + mandatory skill wrappers**.

## 6.2 Automation Levels

| Level | Description | Goal |
|------|------|------|
| L0 Manual | The user explicitly tells the agent to run a specific skill | Current state (to be reduced) |
| L1 Hint | Bootstrap tells the agent "you should check skills" | What superpowers already achieves |
| L2 Forced trigger | Orchestration directly requires running a specific skill/tool at specific state transitions | Core goal of superwagui |
| L3 Background check | Automatically run verify/drift before finishing; block on failure | Must be achieved |

The minimum success line for superwagui is stably reaching **L2 + L3**.

## 6.3 SessionStart / Bootstrap Behavior

Every new session (or after compaction, if the harness supports it) should:

1. Load `spwg-using-superwagui`.
2. Announce:
   - This session uses the superwagui mandatory process.
   - Key checkpoints check the pipeline state.
   - Implementation tasks without spec association are not allowed to enter formal implementation.
3. Try to detect whether a Spec Store already exists in the project; if so, prepare to open it.
4. If there is an unfinished pipeline state (for example, the last stop was PLANNING), restore it and give a prompt.

The Bootstrap text should be short and actionable; avoid it being too long and getting ignored by the model.

## 6.4 Mandatory Gate List

Orchestration must implement the following gates (block if not passed):

| Gate name | Check content | Behavior on failure |
|-----------|----------|------------|
| `has_approved_design` | An approved Design exists | Go back to CLARIFYING |
| `specs_bound` | Valid `spec_ids[]` has been produced | Stay in SPEC_BINDING |
| `plan_has_spec_ids` | Every task has a non-empty spec_ids | Require the plan to be fixed |
| `tests_pass` | Tests pass | Stay in VERIFYING |
| `citations_ok` | Relevant citations pass verification (or a legitimate override) | Block `DONE` (stay in `FINISHING`) |
| `no_blocking_drift` | No blocking items in the drift check (or a legitimate override) | Block `DONE` (stay in `FINISHING`) |
| `review_done` | Critical issues from code review have been handled | Stay in REVIEWING |

## 6.5 Recommended Hook Points (implement according to harness capabilities)

### General concept hooks

- `on_session_start`
- `on_user_message` (determine whether it is a new development request)
- `before_write_production_code` (if interception is possible)
- `before_claim_completion`
- `before_finish_branch`

### Mapping on supported harnesses

- **For those with SessionStart hooks, such as Claude Code**: use the hook to inject the bootstrap and mandatory rules.
- **pi**: use extension + skills registration + MCP server registration.
- If a harness cannot do strong hooks, use skill descriptions + the Orchestration state machine to simulate mandatory behavior as much as possible, and note the limitation in the documentation.

## 6.6 Automation Trigger Scenarios

### Scenario A: The user says "help me build the login feature"

1. `on_user_message` → judged as a new development request
2. Enter CLARIFYING (brainstorming) mandatorily
3. After Design approval, automatically enter SPEC_BINDING
4. Automatically require `spwg-plan-with-specs` (with spec_ids)
5. After entering implementation, automatically run `spwg-verify-before-finish` before finishing

### Scenario B: The user says "fix this bug"

1. Determine the impact scope
2. If it is a small change → still follow the normal pipeline (the fast path was removed in v1.1); run the necessary verification before finishing
3. If there is a behavior change → follow the full or simplified formal process

### Scenario C: The user says "extract the specs of this module"

1. Enter the Reverse path
2. Mandatorily use the scan / reverse related capabilities
3. Enter the review queue
4. After confirmation, the specs become the basis for subsequent development

## 6.7 Automation Behavior on Failure

When a gate fails, the system should:

1. Clearly explain "which gate is currently blocking and why".
2. Give 1–3 actionable next steps (for example, "please update spec X" or "please add tests").
3. Not allow the agent to claim completion with a vague "probably fine".

## 6.8 Observability

To let small-model agents and humans both understand the current state, the following must be provided:

- `spwg-pipeline-status`: current state, gates passed, reasons for not passing, associated spec_ids
- A simple session log or state file (optional, but strongly recommended)

## 6.9 Implementation Priority

1. First build a working state machine + main gates (even if triggering is still mostly hint-based).
2. Then strengthen the SessionStart bootstrap.
3. Then implement `spwg-verify-before-finish` and wire it in front of FINISHING.
4. Finally, add stronger hooks according to each harness's capabilities.

## 6.10 Success Metrics (automation-related)

- For standard new feature requests, the agent does brainstorming first **without** needing a human reminder.
- When ready to finish, the agent runs drift / citation checks **without** needing a human reminder.
- When drift exists, the agent cannot successfully claim "done and ready to merge".
