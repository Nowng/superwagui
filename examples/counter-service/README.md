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

## Manual walkthrough

From the repository root (requires `pnpm install` done once):

```sh
# 0. the tests are the specification — they fail while src/ is absent
mkdir -p /tmp/counter-ws && cp -r examples/counter-service/{requirements.md,design.md,specs-drafts.json,plan.json,package.json,test} /tmp/counter-ws/
cd /tmp/counter-ws && node --test        # red: cannot find ../src/counter.js

# 1. walk the pipeline states (from the superwagui repo root or anywhere
#    with tsx available; the session lives in ./.superwagui/session.json)
npx tsx packages/orchestration/src/cli.ts advance CLARIFYING
npx tsx packages/orchestration/src/cli.ts advance DESIGN_REVIEW
npx tsx packages/orchestration/src/cli.ts record design --by you
npx tsx packages/orchestration/src/cli.ts record specs --ids counter.value,counter.add,counter.reset,counter.negative-guard
npx tsx packages/orchestration/src/cli.ts record plan --file /tmp/counter-ws/plan.json
npx tsx packages/orchestration/src/cli.ts advance SPEC_BINDING   # gate: has_approved_design
npx tsx packages/orchestration/src/cli.ts advance PLANNING       # gate: specs_bound
npx tsx packages/orchestration/src/cli.ts advance READY_TO_IMPLEMENT  # gate: plan_has_spec_ids

# 2. implement (TDD): copy src/ in, watch the tests go green
cp <superwagui-repo>/examples/counter-service/src/counter.js /tmp/counter-ws/src/
cd /tmp/counter-ws && node --test        # green: 4/4

# 3. verify and finish
npx tsx packages/orchestration/src/cli.ts advance IMPLEMENTING
npx tsx packages/orchestration/src/cli.ts verify --test-cmd "node --test"
npx tsx packages/orchestration/src/cli.ts record review --by you
npx tsx packages/orchestration/src/cli.ts advance REVIEWING
npx tsx packages/orchestration/src/cli.ts advance FINISHING
npx tsx packages/orchestration/src/cli.ts advance DONE
```

The automated version of this whole sequence is
`node scripts/phase5-demo.mjs` from the repository root; its recorded
output lives in `RUNLOG.md`.