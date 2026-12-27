# RUNLOG — counter-service example

Recorded runs of the two reproducible paths. Environment: node v22.22.1,
superwagui repo after `pnpm install`, 2026-12-26.

## 1. Automated demo

```sh
node scripts/phase5-demo.mjs        # from the repository root
```

Key output (abridged; every step asserts, the script exits non-zero on any
failure):

```text
step 1: fresh workspace + counter-service example docs
  ok [1]: spwg status reports IDLE
step 2: gate breakpoint — advance SPEC_BINDING before recording design is refused
  ok [2]: advance refused (gate has_approved_design blocking)
step 3: ...
  ok [3]: names the blocking gate has_approved_design
  ok [3]: state did not move after refusal
step 4: spwg record design --by alice → advance SPEC_BINDING
  ok [4]: design recorded
  ok [4]: advance SPEC_BINDING now succeeds
step 5: TDD red/green with node --test
  ok [5]: tests are RED before src exists (expected failure)
  ok [5]: tests are GREEN once src lands
step 6: store build + record specs/plan + advance to IMPLEMENTING
  ok [6]: store built: 4 specs citing src/counter.js:4-29
  ok [6]: record specs binds 4 ids (store-verified)
  ok [6]: unknown spec id is rejected (exit 1)
  ok [6]: advance PLANNING succeeds (specs_bound)
  ok [6]: record plan validates against store ids
  ok [6]: advance READY_TO_IMPLEMENT succeeds (plan_has_spec_ids)
  ok [6]: advance IMPLEMENTING succeeds
step 7: spwg verify (tests + citations + drift) → VERIFYING → REVIEWING
  ok [7]: spwg verify exits 0 (all checks pass)
  ok [7]: tests check passed
  ok [7]: citations check passed (citations verified 4/4)
  ok [7]: drift check passed (drift: 0 finding(s), 4 clean, 0 unverifiable)
  ok [7]: advance VERIFYING succeeds
  ok [7]: advance REVIEWING succeeds (tests_pass)
step 8: record review → FINISHING → verify → DONE
  ok [8]: review recorded
  ok [8]: advance FINISHING succeeds (review_done)
  ok [8]: final spwg verify exits 0
  ok [8]: advance DONE succeeds (citations_ok + no_blocking_drift)
  ok [8]: final state is DONE
PHASE5 DEMO PASS
```

## 2. Manual walkthrough (README.md)

Executed verbatim from `README.md` → *Manual walkthrough* on 2026-12-26.
Key output:

```text
--- step 0 red:
# pass 0
# fail 1                                  # cannot find ../src/counter.js

--- step 2:
advanced: IDLE → CLARIFYING
advanced: CLARIFYING → DESIGN_REVIEW
design recorded: approved by=you
specs recorded: 4 bound
plan recorded: 1 task(s)
advanced: DESIGN_REVIEW → SPEC_BINDING
advanced: SPEC_BINDING → PLANNING
advanced: PLANNING → READY_TO_IMPLEMENT

--- step 3 green:
# pass 4
# fail 0

--- step 4 store:
store built: 4 specs citing src/counter.js:4-29

--- step 5 finish:
advanced: READY_TO_IMPLEMENT → IMPLEMENTING
{ "ok": true, "checks": [ { "id": "tests", "passed": true, ...   # verify: tests + citations + drift
advanced: IMPLEMENTING → VERIFYING
review recorded: done by=you
advanced: VERIFYING → REVIEWING
advanced: REVIEWING → FINISHING
{ "ok": true, ...                                       # final re-verify, all checks pass
advanced: FINISHING → DONE
legalNext: (terminal)
{ "state": "DONE", "legalNext": [], "blocked": [] }     # spwg status
```

Both paths end in state `DONE` with every gate satisfied by real evidence
(tests green, citations verified 4/4 against the store, zero drift findings).