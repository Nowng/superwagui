// Phase 7 T5: large-repo performance benchmark for the reverse pipeline.
// Usage: npx tsx scripts/perf-large-repo.mjs [--files N] [--fns M] [--out <json>]
// Default --out is docs/perf/baseline.local.json (untracked) — the committed
// docs/perf/baseline.json is only refreshed deliberately, never by a run.
//
// Generates a synthetic repo (N files × M functions each), then measures:
//   scan → seed (candidates mined from the facts) → verify → coverage → drift
// Times are machine-dependent; the JSON baseline records the environment so
// future runs can be compared. This is NOT a gate (docs/specs/09: non-enforced gate).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostname, cpus } from 'node:os';

import {
  scanRepo,
  verifyStoreSpecs,
  computeCoverage,
  checkDrift,
} from '../packages/spec-core/src/index.js';
import { seedCandidates as seedCandidatesOrch } from '../packages/orchestration/src/reverse-seed.js';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const files = Number(arg('files', 200));
const fnsPerFile = Number(arg('fns', 10));
const outPath = resolve(arg('out', join(repoRoot, 'docs/perf/baseline.local.json')));

// 1. Generate the synthetic repo.
const workDir = mkdtempSync(join(tmpdir(), 'spwg-perf-'));
const targetDir = join(workDir, 'target');
mkdirSync(join(targetDir, 'src'), { recursive: true });
for (let i = 0; i < files; i++) {
  const lines = [`// synthetic module ${i} — generated for perf benchmarking`, ''];
  for (let j = 0; j < fnsPerFile; j++) {
    lines.push(
      `export function fn_${i}_${j}(a, b) {`,
      `  // body varies so digests differ`,
      `  const seed = ${i * 31 + j};`,
      `  return a + b + seed;`,
      `}`,
      ``,
    );
  }
  writeFileSync(join(targetDir, 'src', `mod-${i}.js`), lines.join('\n'));
}

// 2. Measure each pipeline stage.
const results = {};
const time = (label, fn) => {
  const t0 = performance.now();
  const out = fn();
  results[label] = { ms: +(performance.now() - t0).toFixed(1), ...out };
};

time('scan', () => {
  const r = scanRepo({ repoRoot: targetDir, outPath: join(workDir, 'facts.json') });
  return { fileCount: r.fileCount, factCount: r.factCount };
});

const facts = JSON.parse(readFileSync(join(workDir, 'facts.json'), 'utf8')).facts;

// Candidates mined 1:1 from the extracted facts (every citation verifies).
const candidates = facts
  .filter((f) => f.kind === 'function')
  .map((f) => ({
    id: `req.${f.name}`,
    type: 'requirement',
    ears: 'event',
    statement: `WHEN ${f.name} is called THE SYSTEM SHALL behave as extracted.`,
    sources: [
      { path: f.file, startLine: f.startLine, endLine: f.endLine, digest: f.digest },
    ],
  }));

let seededNodes = [];
// N3: the seed step verifies citations as part of seeding — label it so the
// timing is not mistaken for pure store writes.
time('seed (incl. citation verification)', () => {
  const r = seedCandidatesOrch(candidates, targetDir);
  seededNodes = r.seeded.map((s) => s.node);
  return { seeded: r.seeded.length, passed: r.passed, total: r.total };
});

const nodes = seededNodes;

time('verify', () => {
  const r = verifyStoreSpecs(nodes, targetDir);
  return { passRate: r.passRate };
});

time('coverage', () => {
  const r = computeCoverage(facts, nodes);
  return { denominator: r.denominator, covered: r.covered };
});

time('drift', () => {
  const r = checkDrift(nodes, facts, targetDir);
  return { clean: r.clean, drift: r.drift.length, unverifiable: r.unverifiableIds.length };
});

// 3. Report.
const fnTotal = files * fnsPerFile;
console.log(`perf-large-repo: files=${files} fns/file=${fnsPerFile} (~${fnTotal} functions)`);
for (const [label, r] of Object.entries(results)) {
  console.log(`  ${label.padEnd(9)} ${String(r.ms).padStart(9)} ms   ${JSON.stringify(
    Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'ms')),
  )}`);
}

const baseline = {
  generatedAt: new Date().toISOString(),
  note: 'machine-dependent baseline; not a gate. Compare like-for-like (same --files/--fns).',
  workload: { files, fnsPerFile, functions: fnTotal, candidates: candidates.length },
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: cpus().length,
    cpuModel: cpus()[0]?.model ?? 'unknown',
    hostname: hostname(),
  },
  results,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(baseline, null, 2) + '\n');
console.log(`baseline written: ${outPath}`);

rmSync(workDir, { recursive: true, force: true });