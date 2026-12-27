# Counter Service — superwagui end-to-end example

A deliberately tiny project (an in-memory counter) used to demonstrate the
full superwagui happy path:

requirements → design → bind specs → plan → TDD implement → verify → finish

## Layout

| File | Role in the pipeline |
|---|---|
| `requirements.md` | EARS requirements, one stable id per requirement (`counter.value`, `counter.add`, `counter.reset`, `counter.negative-guard`) |
| `design.md` | Module API (`createCounter()`), state invariant, error strategy, traceability table |
| `specs-drafts.json` | Spec drafts for the bind phase (`status: generated`, empty sources — citations are added at implementation time) |
| `plan.json` | Implementation plan; every task carries `spec_ids` referencing the drafts |
| `src/counter.js` | Implementation (lands after the tests are red — TDD) |
| `test/counter.test.js` | One `node:test` case per spec id |
| `package.json` | `{"type": "module"}`, no dependencies |
| `build-store.ts` | Store builder for the manual path: scans the workspace, writes the 4 drafts into a store citing the real `createCounter` fact |
| `RUNLOG.md` | Recorded output of the demo and of a manual walkthrough |

## Manual walkthrough

Requires `pnpm install` done once in the superwagui repo. Note the two
cwd-sensitive pieces: the pipeline session lives in `<cwd>/.superwagui/session.json`
and `spwg verify` runs its test command in the CLI process's cwd — so every
`spwg` command below runs **from the workspace**, with absolute paths into
the repo.

```sh
# 0. scratch workspace; the tests are the specification and are RED
#    while src/ is absent.
mkdir -p /tmp/counter-ws
cp -r examples/counter-service/{requirements.md,design.md,specs-drafts.json,plan.json,package.json,test} /tmp/counter-ws/
cd /tmp/counter-ws && node --test        # red: cannot find ../src/counter.js

# 1. point at your checkout.
REPO=/path/to/superwagui                          # adjust to your checkout
SW="$REPO/node_modules/.bin/tsx $REPO/packages/orchestration/src/cli.ts"

# 2. walk the states, recording each upstream decision as it happens.
#    (--store is optional here — the store is built in step 4, after src
#    lands, because the scan needs the real code.)
$SW advance CLARIFYING
$SW advance DESIGN_REVIEW
$SW record design --by you
$SW record specs --ids counter.value,counter.add,counter.reset,counter.negative-guard
$SW record plan --file plan.json
$SW advance SPEC_BINDING          # gate: has_approved_design
$SW advance PLANNING              # gate: specs_bound
$SW advance READY_TO_IMPLEMENT    # gate: plan_has_spec_ids

# 3. implement (TDD): copy src/ in, watch the tests go green.
mkdir -p src && cp "$REPO/examples/counter-service/src/counter.js" src/
node --test                       # green: 4/4

# 4. build the spec store so citations + drift have something to verify
#    against. Store root = workspace (wagui convention).
"$REPO/node_modules/.bin/tsx" "$REPO/examples/counter-service/build-store.ts" /tmp/counter-ws

# 5. verify and finish.
$SW advance IMPLEMENTING
$SW verify --test-cmd "node --test" --store /tmp/counter-ws   # tests + citations + drift
$SW advance VERIFYING
$SW record review --by you
$SW advance REVIEWING             # gate: tests_pass
$SW advance FINISHING             # gate: review_done
$SW verify --test-cmd "node --test" --store /tmp/counter-ws   # final re-verify
$SW advance DONE                  # gates: citations_ok + no_blocking_drift
$SW status                        # "state": "DONE"
```

If a step is skipped (e.g. no `record design`), the corresponding `advance`
is refused with exit 1 and names the blocking gate — that is the pipeline
enforcement working, not a bug.

The automated version of this whole sequence is
`node scripts/phase5-demo.mjs` from the repository root; its recorded
output lives in `RUNLOG.md`.