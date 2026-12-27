// Phase 6 end-to-end demo: the reverse-engineering path through the real CLI,
// bridged into the normal lifecycle.
// Usage: node scripts/phase6-demo.mjs
//   workspace defaults to a fresh mkdtemp directory; the reverse-demo example
//   (examples/reverse-demo) supplies the target codebase + mined candidates.
// Exit 0 = all steps passed (prints PHASE6 DEMO PASS), non-zero = a step failed.
//
// Story (mirrors docs/superwagui/plans/2026-12-26-phase-6-reverse.md Task 5):
//  1. fresh workspace with the example target codebase → `spwg scan` extracts facts
//  2. `spwg seed` mines 4 candidates into a store: 3 citation-verified land in
//     under_review, 1 with a baked-in bad digest lands in unknown (the rework pool)
//  3. `spwg review list` shows the 3 under_review specs; the broken one is NOT
//     confirmable — the lifecycle gate refuses unknown → confirmed (exit 1)
//  4. the 3 verified specs are confirmed by a human reviewer
//  5. rework: a corrected candidates file re-seeds the broken id →
//     unknown → under_review (legal), then it is confirmed like the rest
//  6. bridge into the normal lifecycle: record design/specs/plan, advance to
//     IMPLEMENTING, `spwg verify` (tests + citations + drift) passes
//  7. `spwg coverage` reports 4/4 functions covered; `spwg dossier` renders the store
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../..');
const cliPath = join(repoRoot, 'packages/orchestration/src/cli.ts');
const tsxBin = join(repoRoot, 'node_modules/.bin/tsx');
const exampleDir = join(repoRoot, 'examples/reverse-demo');
const targetDir = join(exampleDir, 'target');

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

const workspace = mkdtempSync(join(tmpdir(), 'superwagui-phase6-'));
// wagui convention: the store root IS the repo root (specs/, facts/ live
// alongside the code), so sourceRoot defaults correctly for verify/seed.
const storeRoot = workspace;
console.log(`workspace: ${workspace}`);

try {
  // Step 1: fresh workspace with the example target codebase; scan it.
  console.log('step 1: fresh workspace + spwg scan');
  for (const f of ['package.json', 'slugify.js', 'clamp.js', 'retry.js']) {
    cpSync(join(targetDir, f), join(workspace, f));
  }
  const scan = run(['scan', workspace], workspace);
  assert(scan.status === 0, '1', 'spwg scan exits 0');
  assert(scan.stdout.includes('scan: 3 file(s), 4 fact(s)'), '1', `extracts 4 function facts (${scan.stdout.split('\n')[0]})`);
  assert(existsSync(join(workspace, 'facts', 'facts.json')), '1', 'facts written to <workspace>/facts/facts.json');

  // Step 2: seed the mined candidates — 3 verified, 1 broken digest.
  console.log('step 2: spwg seed (3 verified → under_review, 1 broken → unknown)');
  const seed = run(['seed', join(exampleDir, 'candidates.json'), '--store', storeRoot, '--repo', workspace, '--by', 'demo'], workspace);
  assert(seed.status === 0, '2', 'spwg seed exits 0');
  assert(seed.stdout.includes('seed: 3/4 citation-verified'), '2', 'seed reports 3/4 citation-verified');
  assert(seed.stdout.includes('seeded req.retry.backoff: unknown (unverified citation)'), '2', 'broken candidate lands in unknown (rework pool)');

  // Step 3: review queue + the gate bite.
  console.log('step 3: spwg review list + gate refuses the broken spec');
  const list = run(['review', 'list', '--store', storeRoot], workspace);
  assert(list.status === 0 && list.stdout.includes('3 spec(s) in review queue'), '3', 'review list shows 3 under_review specs');
  assert(list.stdout.includes('req.slugify.ascii'), '3', 'queue lists req.slugify.ascii');
  assert(!list.stdout.includes('req.retry.backoff'), '3', 'broken spec is NOT in the under_review queue');
  const brokenConfirm = run(['review', 'confirm', 'req.retry.backoff', '--store', storeRoot, '--by', 'alice'], workspace);
  assert(brokenConfirm.status === 1, '3', 'confirming the broken spec exits 1');
  assert(brokenConfirm.stdout.includes('confirm rejected: transition rejected: illegal_transition (unknown -> confirmed)'), '3', 'lifecycle gate names the illegal transition');

  // Step 4: confirm the three verified specs.
  console.log('step 4: spwg review confirm × 3');
  for (const id of ['req.slugify.ascii', 'req.clamp.bounds', 'req.retry.predicate']) {
    const c = run(['review', 'confirm', id, '--store', storeRoot, '--repo', workspace, '--by', 'alice'], workspace);
    assert(c.status === 0 && c.stdout.includes(`confirmed: ${id} by=alice`), '4', `confirmed ${id}`);
  }

  // Step 5: rework the broken candidate with a corrected digest.
  console.log('step 5: rework — corrected seed moves unknown → under_review → confirmed');
  const rework = run(['seed', join(exampleDir, 'candidates-rework.json'), '--store', storeRoot, '--repo', workspace, '--by', 'demo'], workspace);
  assert(rework.status === 0 && rework.stdout.includes('updated req.retry.backoff: under_review'), '5', 'corrected candidate re-enters review as under_review');
  const confirm4 = run(['review', 'confirm', 'req.retry.backoff', '--store', storeRoot, '--repo', workspace, '--by', 'alice'], workspace);
  assert(confirm4.status === 0 && confirm4.stdout.includes('confirmed: req.retry.backoff by=alice'), '5', 'reworked spec confirms');

  // Step 6: bridge into the normal lifecycle.
  console.log('step 6: bridge — record design/specs/plan, advance to IMPLEMENTING');
  const d1 = run(['advance', 'CLARIFYING'], workspace);
  assert(d1.status === 0, '6', 'advance CLARIFYING succeeds');
  const d2 = run(['advance', 'DESIGN_REVIEW'], workspace);
  assert(d2.status === 0, '6', 'advance DESIGN_REVIEW succeeds');
  const design = run(['record', 'design', '--by', 'alice'], workspace);
  assert(design.status === 0 && design.stdout.includes('design recorded: approved by=alice'), '6', 'design recorded');
  const d3 = run(['advance', 'SPEC_BINDING'], workspace);
  assert(d3.status === 0, '6', 'advance SPEC_BINDING succeeds');
  const ids = 'req.slugify.ascii,req.clamp.bounds,req.retry.predicate,req.retry.backoff';
  const specs = run(['record', 'specs', '--ids', ids, '--store', storeRoot], workspace);
  assert(specs.status === 0 && specs.stdout.includes('specs recorded: 4 bound'), '6', 'record specs binds all 4 ids (store-verified)');
  const d4 = run(['advance', 'PLANNING'], workspace);
  assert(d4.status === 0, '6', 'advance PLANNING succeeds');
  const plan = run(['record', 'plan', '--file', join(exampleDir, 'plan.json'), '--store', storeRoot], workspace);
  assert(plan.status === 0 && plan.stdout.includes('plan recorded: 3 task(s)'), '6', 'record plan validates against store ids');
  const vp = run(['validate-plan', join(exampleDir, 'plan.json')], workspace);
  assert(vp.status === 0 && vp.stdout.includes('validation passed'), '6', 'validate-plan passes');
  const d5 = run(['advance', 'READY_TO_IMPLEMENT'], workspace);
  const d6 = run(['advance', 'IMPLEMENTING'], workspace);
  assert(d5.status === 0 && d6.status === 0, '6', 'advance READY_TO_IMPLEMENT → IMPLEMENTING');

  // Step 7: verification + coverage + dossier.
  console.log('step 7: spwg verify + spwg coverage + spwg dossier');
  const verify = run(['verify', '--test-cmd', 'true', '--store', storeRoot], workspace);
  assert(verify.status === 0, '7', 'spwg verify exits 0');
  const report = JSON.parse(verify.stdout);
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
  assert(byId.tests?.passed === true, '7', 'tests check passed');
  assert(byId.citations?.passed === true, '7', `citations check passed (${byId.citations?.detail})`);
  assert(byId.drift?.passed === true, '7', `drift check passed (${byId.drift?.detail})`);
  const cov = run(['coverage', '--store', storeRoot, '--facts', join(workspace, 'facts', 'facts.json')], workspace);
  assert(cov.status === 0 && cov.stdout.includes('coverage: covered 4 / denominator 4 (0 gap(s))'), '7', 'coverage is 4/4 with no gaps');
  const dossierOut = join(workspace, 'dossier-out');
  const dossier = run(['dossier', '--store', storeRoot, '--out', dossierOut], workspace);
  assert(dossier.status === 0, '7', 'spwg dossier exits 0');
  assert(existsSync(join(dossierOut, 'index.html')), '7', 'dossier index.html rendered');

  console.log('PHASE6 DEMO PASS');
} finally {
  rmSync(workspace, { recursive: true, force: true });
}