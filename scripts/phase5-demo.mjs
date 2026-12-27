// Phase 5 end-to-end demo: the full happy path through the real CLI.
// Usage: node scripts/phase5-demo.mjs
//   workspace defaults to a fresh mkdtemp directory; the counter-service
//   example (examples/counter-service) is the development subject.
// Exit 0 = all steps passed (prints PHASE5 DEMO PASS), non-zero = a step failed.
//
// Story (mirrors docs/superwagui/plans/2026-12-26-phase-5-examples.md Task 5):
//  1. fresh workspace + example docs → `spwg status` reports IDLE
//  2. `spwg advance CLARIFYING` then `spwg advance DESIGN_REVIEW` (the bootstrap's
//     forced first steps — never write code first)
//  3. gate breakpoint: `spwg advance SPEC_BINDING` is refused (exit 1) until
//     the design approval is recorded — the hard track bites
//  4. `spwg record design` → advance SPEC_BINDING succeeds
//  5. TDD: tests land first and `node --test` is RED; src lands and it is GREEN
//  6. specs are written into a real store (tsx imports spec-core src; every
//     node cites the extracted `createCounter` fact so citations AND drift
//     can pass honestly), then `spwg record specs` / `spwg record plan` and
//     advance SPEC_BINDING → PLANNING → READY_TO_IMPLEMENT → IMPLEMENTING
//  7. `spwg verify --test-cmd "node --test" --store …` → VERIFYING → REVIEWING
//  8. `spwg record review` → FINISHING → verify again → `spwg advance DONE`
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../..');
const cliPath = join(repoRoot, 'packages/orchestration/src/cli.ts');
const tsxBin = join(repoRoot, 'node_modules/.bin/tsx');
const exampleDir = join(repoRoot, 'examples/counter-service');

function fail(step, msg) {
  console.error(`DEMO FAIL at ${step}: ${msg}`);
  process.exit(1);
}

function assert(cond, step, msg) {
  if (!cond) fail(step, msg);
  console.log(`  ok [${step}]: ${msg}`);
}

// Run the CLI in `cwd`; returns {stdout, stderr, status} without throwing.
function run(args, cwd) {
  try {
    const stdout = execFileSync(tsxBin, [cliPath, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { stdout, stderr: '', status: 0 };
  } catch (e) {
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', status: e.status ?? 1 };
  }
}

// Run a bare shell command in `cwd` (for the TDD red/green `node --test`).
function runCmd(cmd, cwd) {
  try {
    const stdout = execFileSync(cmd, { cwd, encoding: 'utf8', shell: true, stdio: 'pipe' });
    return { stdout, status: 0 };
  } catch (e) {
    return { stdout: `${e.stdout ?? ''}${e.stderr ?? ''}`, status: e.status ?? 1 };
  }
}

const workspace = mkdtempSync(join(tmpdir(), 'superwagui-phase5-'));
// wagui convention: the store root IS the repo root (specs/, facts/ live
// alongside the code), so SpecStore.open(storeRoot) defaults sourceRoot
// correctly for the verify CLI.
const storeRoot = workspace;
console.log(`workspace: ${workspace}`);

try {
  // Step 1: fresh workspace with the example's docs and package manifest.
  // The example keeps its docs flat (no docs/ subdir), so copy the known files.
  console.log('step 1: fresh workspace + counter-service example docs');
  for (const f of ['package.json', 'requirements.md', 'design.md', 'specs-drafts.json', 'plan.json']) {
    cpSync(join(exampleDir, f), join(workspace, f));
  }
  const idle = run(['status'], workspace);
  assert(idle.status === 0, '1', 'spwg status exits 0');
  assert(JSON.parse(idle.stdout).state === 'IDLE', '1', 'fresh workspace state is IDLE');

  // Step 2: the bootstrap's forced first steps — never write code first.
  console.log('step 2: spwg advance CLARIFYING → DESIGN_REVIEW');
  const adv = run(['advance', 'CLARIFYING'], workspace);
  assert(adv.status === 0, '2', 'advance CLARIFYING exits 0');
  assert(adv.stdout.includes('advanced: IDLE \u2192 CLARIFYING'), '2', 'prints advanced: IDLE \u2192 CLARIFYING');
  const adv2 = run(['advance', 'DESIGN_REVIEW'], workspace);
  assert(adv2.status === 0 && adv2.stdout.includes('advanced: CLARIFYING \u2192 DESIGN_REVIEW'), '2', 'advance DESIGN_REVIEW succeeds');

  // Step 3: gate breakpoint — SPEC_BINDING needs a recorded design approval.
  console.log('step 3: gate breakpoint — advance SPEC_BINDING before record design');
  const blocked = run(['advance', 'SPEC_BINDING'], workspace);
  assert(blocked.status === 1, '3', 'advance SPEC_BINDING exits 1 (gate blocked)');
  assert(blocked.stdout.includes('gate blocked'), '3', 'prints gate blocked');
  assert(blocked.stdout.includes('has_approved_design'), '3', 'names the blocking gate has_approved_design');
  assert(JSON.parse(run(['status'], workspace).stdout).state === 'DESIGN_REVIEW', '3', 'state did not move after refusal');

  // Step 4: record the design approval (auditable decision), then advance.
  console.log('step 4: spwg record design --by alice → advance SPEC_BINDING');
  const design = run(['record', 'design', '--by', 'alice'], workspace);
  assert(design.status === 0 && design.stdout.includes('design recorded: approved by=alice'), '4', 'design recorded');
  const toBinding = run(['advance', 'SPEC_BINDING'], workspace);
  assert(toBinding.status === 0 && toBinding.stdout.includes('advanced: DESIGN_REVIEW \u2192 SPEC_BINDING'), '4', 'advance SPEC_BINDING now succeeds');

  // Step 5: TDD — tests land first (RED), then src (GREEN).
  console.log('step 5: TDD red/green with node --test');
  cpSync(join(exampleDir, 'test'), join(workspace, 'test'), { recursive: true });
  const red = runCmd('node --test', workspace);
  assert(red.status !== 0, '5', 'tests are RED before src exists (expected failure)');
  cpSync(join(exampleDir, 'src'), join(workspace, 'src'), { recursive: true });
  const green = runCmd('node --test', workspace);
  assert(green.status === 0, '5', 'tests are GREEN once src lands');

  // Step 6: build the spec store (specs cite the extracted createCounter
  // fact, so citation + drift verification can pass honestly), then record
  // the specs/plan decisions and advance through PLANNING → IMPLEMENTING.
  console.log('step 6: store build + record specs/plan + advance to IMPLEMENTING');
  const buildScript = join(workspace, 'build-store.ts');
  writeFileSync(
    buildScript,
    `import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpecStore } from ${JSON.stringify(join(repoRoot, 'packages/spec-core/src/store/store.js'))};
import { scanRepo } from ${JSON.stringify(join(repoRoot, 'packages/spec-core/src/facts/scan.js'))};

const [workspace, storeRoot, draftsPath] = process.argv.slice(2);
const CITED = 'src/counter.js';

// Scan the workspace so specs can cite a REAL extracted fact.
scanRepo({ repoRoot: workspace, outPath: join(storeRoot, 'facts', 'facts.json') });
const facts = JSON.parse(readFileSync(join(storeRoot, 'facts', 'facts.json'), 'utf8')).facts;
const fn = facts.find((f) => f.kind === 'function' && f.name === 'createCounter' && f.file === CITED);
if (!fn) throw new Error('scan found no createCounter fact in ' + CITED);

const drafts = JSON.parse(readFileSync(draftsPath, 'utf8'));
const store = SpecStore.open(storeRoot, { sourceRoot: workspace, create: true });
for (const draft of drafts) {
  const ears = draft.ears.startsWith('When') ? 'event' : draft.ears.startsWith('If') ? 'unwanted' : 'ubiquitous';
  store.upsert(
    {
      id: draft.id,
      type: draft.type,
      ears,
      status: 'generated',
      nature: draft.nature,
      origin: draft.origin,
      confidence: 0.9,
      title: draft.title,
      sources: [{ path: CITED, startLine: fn.startLine, endLine: fn.endLine, digest: fn.digest, certainty: 'static' }],
      edges: [],
      review: [],
    },
    { body: draft.ears + '\\n\\n' + draft.body, by: 'phase5-demo' },
  );
}
store.close();
console.log('store built: ' + drafts.length + ' specs citing ' + CITED + ':' + fn.startLine + '-' + fn.endLine);
`,
  );
  const build = runCmd(
    `${JSON.stringify(tsxBin)} ${JSON.stringify(buildScript)} ${JSON.stringify(workspace)} ${JSON.stringify(storeRoot)} ${JSON.stringify(join(workspace, 'specs-drafts.json'))}`,
    repoRoot,
  );
  if (build.status !== 0) fail('6', `store build failed:\n${build.stdout}`);
  console.log(`  ok [6]: ${build.stdout.trim()}`);

  const ids = 'counter.value,counter.add,counter.reset,counter.negative-guard';
  const specs = run(['record', 'specs', '--ids', ids, '--store', storeRoot], workspace);
  assert(specs.status === 0 && specs.stdout.includes('specs recorded: 4 bound'), '6', 'record specs binds 4 ids (store-verified)');
  const ghost = run(['record', 'specs', '--ids', 'counter.ghost', '--store', storeRoot], workspace);
  assert(ghost.status === 1 && ghost.stdout.includes('counter.ghost'), '6', 'unknown spec id is rejected (exit 1)');

  const toPlanning = run(['advance', 'PLANNING'], workspace);
  assert(toPlanning.status === 0 && toPlanning.stdout.includes('advanced: SPEC_BINDING \u2192 PLANNING'), '6', 'advance PLANNING succeeds (specs_bound)');
  const plan = run(['record', 'plan', '--file', join(workspace, 'plan.json'), '--store', storeRoot], workspace);
  assert(plan.status === 0 && plan.stdout.includes('plan recorded: 1 task(s)'), '6', 'record plan validates against store ids');
  const toReady = run(['advance', 'READY_TO_IMPLEMENT'], workspace);
  assert(toReady.status === 0 && toReady.stdout.includes('advanced: PLANNING \u2192 READY_TO_IMPLEMENT'), '6', 'advance READY_TO_IMPLEMENT succeeds (plan_has_spec_ids)');
  const toImpl = run(['advance', 'IMPLEMENTING'], workspace);
  assert(toImpl.status === 0, '6', 'advance IMPLEMENTING succeeds');

  // Step 7: verification gate — tests + citations + drift all pass.
  console.log('step 7: spwg verify (tests + citations + drift) → VERIFYING → REVIEWING');
  const verify1 = run(['verify', '--test-cmd', 'node --test', '--store', storeRoot], workspace);
  assert(verify1.status === 0, '7', 'spwg verify exits 0 (all checks pass)');
  const report1 = JSON.parse(verify1.stdout);
  const byId = Object.fromEntries(report1.checks.map((c) => [c.id, c]));
  assert(byId.tests?.passed === true, '7', 'tests check passed');
  assert(byId.citations?.passed === true, '7', `citations check passed (${byId.citations?.detail})`);
  assert(byId.drift?.passed === true, '7', `drift check passed (${byId.drift?.detail})`);
  const toVerify = run(['advance', 'VERIFYING'], workspace);
  assert(toVerify.status === 0 && toVerify.stdout.includes('advanced: IMPLEMENTING \u2192 VERIFYING'), '7', 'advance VERIFYING succeeds');
  const toReview = run(['advance', 'REVIEWING'], workspace);
  assert(toReview.status === 0 && toReview.stdout.includes('advanced: VERIFYING \u2192 REVIEWING'), '7', 'advance REVIEWING succeeds (tests_pass)');

  // Step 8: review recorded → FINISHING → final verify → DONE.
  console.log('step 8: record review → FINISHING → verify → DONE');
  const review = run(['record', 'review', '--by', 'bob'], workspace);
  assert(review.status === 0 && review.stdout.includes('review recorded: done by=bob'), '8', 'review recorded');
  const toFinish = run(['advance', 'FINISHING'], workspace);
  assert(toFinish.status === 0 && toFinish.stdout.includes('advanced: REVIEWING → FINISHING'), '8', 'advance FINISHING succeeds (review_done)');
  const verify2 = run(['verify', '--test-cmd', 'node --test', '--store', storeRoot], workspace);
  assert(verify2.status === 0, '8', 'final spwg verify exits 0');
  const toDone = run(['advance', 'DONE'], workspace);
  assert(toDone.status === 0 && toDone.stdout.includes('advanced: FINISHING → DONE'), '8', 'advance DONE succeeds (citations_ok + no_blocking_drift)');
  const finalState = JSON.parse(run(['status'], workspace).stdout);
  assert(finalState.state === 'DONE', '8', 'final state is DONE');

  console.log('PHASE5 DEMO PASS');
} finally {
  rmSync(workspace, { recursive: true, force: true });
}