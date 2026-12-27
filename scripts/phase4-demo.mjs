// Phase 4 bootstrap demo: the soft track, end to end through the real CLI.
// Usage: node scripts/phase4-demo.mjs
//   workspace defaults to a fresh mkdtemp directory.
// Exit 0 = all steps passed (prints PHASE4 DEMO PASS), non-zero = any step failed.
//
// Story (mirrors docs/superwagui/plans/2026-12-26-phase-4-bootstrap.md Task 5):
//  1. fresh workspace → `spwg status` reports IDLE
//  2. a new development request arrives → the bootstrap declares the first
//     mechanical step is `spwg advance CLARIFYING` (never write code first)
//  3. `spwg advance CLARIFYING` succeeds and `spwg status` shows CLARIFYING
//  4. an illegal jump (CLARIFYING → PLANNING is legal only after gates, but
//     IDLE → PLANNING was rejected earlier; here we demo IDLE → REVIEWING)
//     is refused with exit 1 + legalNext
//  5. the bootstrap skill's forced-flow declaration is printed as evidence
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../..');
const cliPath = join(repoRoot, 'packages/orchestration/src/cli.ts');
const tsxBin = join(repoRoot, 'node_modules/.bin/tsx');
const skillPath = join(repoRoot, 'packages/skills/spwg-using-superwagui/SKILL.md');

function fail(msg) {
  console.error(`DEMO FAIL: ${msg}`);
  process.exit(1);
}

function assert(cond, msg) {
  if (!cond) fail(msg);
  console.log(`  ok: ${msg}`);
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
    const err = e;
    return { stdout: err.stdout ?? '', stderr: err.stderr ?? '', status: err.status ?? 1 };
  }
}

const workspace = mkdtempSync(join(tmpdir(), 'superwagui-phase4-'));
console.log(`workspace: ${workspace}`);

try {
  // Step 1: fresh workspace is IDLE.
  console.log('step 1: fresh workspace reports IDLE');
  const idle = run(['status'], workspace);
  assert(idle.status === 0, 'spwg status exits 0');
  const idleReport = JSON.parse(idle.stdout);
  assert(idleReport.state === 'IDLE', 'fresh workspace state is IDLE');

  // Step 2: simulate a new development request. The bootstrap skill (injected
  // by the pi extension at session start) declares the mandatory first step.
  console.log('step 2: new development request → bootstrap declares forced flow');
  assert(readFileSync(skillPath, 'utf8').includes('spwg-using-superwagui'), 'bootstrap skill exists');

  // Step 3: the mechanical entry point — advance into CLARIFYING, not code.
  console.log('step 3: spwg advance CLARIFYING');
  const adv = run(['advance', 'CLARIFYING'], workspace);
  assert(adv.status === 0, 'advance CLARIFYING exits 0');
  assert(adv.stdout.includes('advanced: IDLE → CLARIFYING'), 'prints IDLE → CLARIFYING');
  assert(adv.stdout.includes('legalNext'), 'prints legalNext options');
  const clarifying = JSON.parse(run(['status'], workspace).stdout);
  assert(clarifying.state === 'CLARIFYING', 'spwg status now shows CLARIFYING');

  // Step 4: an illegal jump is refused mechanically (hard track).
  console.log('step 4: illegal jump CLARIFYING → REVIEWING is refused');
  const bad = run(['advance', 'REVIEWING'], workspace);
  assert(bad.status === 1, 'illegal advance exits 1');
  assert(bad.stdout.includes('illegal transition'), 'prints illegal transition reason');
  assert(bad.stdout.includes('legalNext'), 'prints legalNext so the agent can recover');
  const stillClarifying = JSON.parse(run(['status'], workspace).stdout);
  assert(stillClarifying.state === 'CLARIFYING', 'state did not move after refusal');

  // Step 5: show the forced-flow declaration the bootstrap injects.
  console.log('step 5: bootstrap forced-flow declaration (excerpt)');
  const skill = readFileSync(skillPath, 'utf8');
  const excerpt = skill
    .split('\n')
    .filter((l) => /EXTREMELY|spwg advance CLARIFYING|do NOT write code/.test(l))
    .slice(0, 6)
    .join('\n');
  console.log(excerpt ? excerpt : '(skill body has no marker lines — showing first lines)');
  if (!excerpt) console.log(skill.split('\n').slice(0, 8).join('\n'));

  console.log('PHASE4 DEMO PASS');
} finally {
  rmSync(workspace, { recursive: true, force: true });
}