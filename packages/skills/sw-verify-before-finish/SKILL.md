---
name: sw-verify-before-finish
description: Use before claiming any work complete, fixed, or passing, or before committing/merging — run the superwagui verification pipeline (tests, citations, drift) and never assert success without a passing report.
---

# Verify Before Finish

## Overview

Claiming "done" without evidence is the failure mode this skill exists to
prevent. In superwagui, "done" has a mechanical definition: the `sw verify`
report must pass. This skill wires that report into your completion habit —
adapted from superpowers' `verification-before-completion`, extended with the
wagui citation/drift gates that superpowers does not have.

**Core rule: no success claim without a passing verification report.**

## The procedure

1. **Run the full verification.** From the project root (where
   `.superwagui/session.json lives):

   ```bash
   npx tsx packages/orchestration/src/cli.ts verify --store <store-root>
   ```

   Or via the test-command override if the project's suite is not `pnpm test`:

   ```bash
   npx tsx packages/orchestration/src/cli.ts verify --store <store-root> --test-cmd "<cmd>"
   ```

   The command runs three checks and prints a JSON report:

   - `tests` — the test suite exits 0.
   - `citations` — every spec in the store cites sources that exist, with
     correct line ranges and matching digests (`swg_verify_citations` logic).
   - `drift` — no cited code has changed/moved/vanished under the spec
     (`swg_check_drift` logic).

   Exit code is 0 only when all three pass; 1 otherwise. The report and the
   resulting gate flags are folded into the session and the audit log.

2. **Read the report, not just the exit code.** For every failing check, the
   report carries `detail` and `suggestions`. Follow them:
   - tests fail → fix the failing tests, re-run.
   - citations fail → the report names the failing spec ids; repair each
     spec's sources via `swg_spec_upsert`, then re-run.
   - drift fail → the report lists drift kinds (changed/moved/missing);
     update citations to current code via `swg_spec_upsert`, or supersede
     specs that no longer apply.

3. **Re-run until green.** Verification is a loop, not a one-shot. Each fix
   changes the code, which can create new drift — verify again after every
   round.

4. **Only then claim completion.** When the report is green, you may state
   the work is complete, citing the passing report. Before that: no "done",
   no "fixed", no "tests pass", no commit-as-final, no merge.

## Overrides are human decisions, not escapes

If a check genuinely cannot pass now (accepted risk, legacy citation, etc.),
the **human** records an override — the agent must not self-serve one:

```bash
npx tsx packages/orchestration/src/cli.ts override <gate> --by <who> --reason "<why>"
```

- `<gate>` must be an evidence gate — `citations_ok` or `no_blocking_drift`.
  `tests_pass` and the decision gates are **not** overridable; fix them.
- `--by` and `--reason` are mandatory and non-empty; the record lands in the
  session audit log with a timestamp.
- An override unblocks the corresponding gate; it does **not** make the
  failing report pass. The report stays red and on record.

If asked to "just mark it done", the correct response is: run verify, show
the report, and ask the human how to proceed — for evidence gates they may
record an override; never silently override.

## Red flags — stop and follow the procedure

- "Should pass, I'm confident" → run it anyway.
- "The tests were green five minutes ago" → re-run; code moved since.
- "Only a small fix" → small fixes create drift too.
- Wanting to write the override command yourself → overrides are the
  human's decision; propose, do not execute.

## Why this shape

- Superpowers teaches verify-before-completion; wagui teaches that specs are
  only as good as their citations. superwagui fuses both: a completion claim
  must survive tests, citations, and drift — or a recorded human override.
- The report is machine-readable JSON so the pipeline (`sw verify` → gates →
  DONE) and the human conversation read the same evidence.