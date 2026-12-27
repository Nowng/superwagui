---
name: spwg-pipeline-status
description: Report the superwagui pipeline state, legal next states, and why transitions are blocked. Use when the user asks where the pipeline is, or when the agent is unsure why it cannot advance to the next stage.
---

# spwg-pipeline-status

## When to trigger
- The user asks about the current pipeline state or what stage the work is at.
- The agent is about to call an advance/transition and wants to know whether gates will block it.
- A transition was refused and the agent (or user) needs the reason.

## Inputs
- Working directory containing `.superwagui/session.json` (the Phase 1 session file). No file ⇒ a fresh IDLE pipeline.

## How to run
```bash
pi spwg status
```
(In a source checkout without `pi install`, run the same command via
`npx tsx packages/orchestration/src/cli.ts status` instead.)

## Outputs
JSON with three fields:
- `state` — current pipeline state (one of the 11 states).
- `legalNext` — states reachable by a single legal transition from `state`.
- `blocked` — for each blocked target: `to` plus the failing gate ids and reasons. Targets whose gates all pass are omitted.

## Failure behavior
- No session file ⇒ report `state: IDLE`, `legalNext: ["CLARIFYING"]`, empty `blocked`.
- Unknown subcommand ⇒ exit code 2 with a message on stderr.
- Corrupt/missing session fields ⇒ `Pipeline.load` throws; surface the error instead of guessing.

## Hand-off
The next stage per `docs/specs/03-CORE-WORKFLOW.md`; gate semantics per `docs/specs/06-AUTOMATION-AND-HOOKS.md`. Note: persistence/session lifecycle beyond status reporting is Phase 4 — this skill only reads state.