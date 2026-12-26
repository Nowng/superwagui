// Phase 1 status CLI + Phase 2 validation subcommands + Phase 3 verify/override + Phase 4 advance + Phase 5 record + Phase 6 reverse path.
// Usage: npx tsx packages/orchestration/src/cli.ts status
//        npx tsx packages/orchestration/src/cli.ts validate-specs <drafts.json>
//        npx tsx packages/orchestration/src/cli.ts validate-plan <plan.json>
//        npx tsx packages/orchestration/src/cli.ts verify [--store <root>] [--test-cmd <cmd>]
//        npx tsx packages/orchestration/src/cli.ts override <gate> --by <who> --reason <text>
//        npx tsx packages/orchestration/src/cli.ts advance <STATE>
//        npx tsx packages/orchestration/src/cli.ts record design --by <who>
//        npx tsx packages/orchestration/src/cli.ts record specs --ids a,b,c [--store <root>]
//        npx tsx packages/orchestration/src/cli.ts record plan --file <plan.json> [--store <root>]
//        npx tsx packages/orchestration/src/cli.ts record review --by <who>
//        npx tsx packages/orchestration/src/cli.ts scan <repo> [--out <facts.json>]
//        npx tsx packages/orchestration/src/cli.ts seed <candidates.json> --store <root> [--repo <repoRoot>] [--by <who>]
//        npx tsx packages/orchestration/src/cli.ts review list [--store <root>] [--status <status>] [--limit <n>]
//        npx tsx packages/orchestration/src/cli.ts review confirm <id> --store <root> [--repo <repoRoot>] --by <who> [--note <text>]
//        npx tsx packages/orchestration/src/cli.ts review reject <id> --store <root> --by <who> --note <reason>
//        npx tsx packages/orchestration/src/cli.ts coverage --store <root> --facts <facts.json> [--module <m>] [--kind <k>]
//        npx tsx packages/orchestration/src/cli.ts dossier --store <root> --out <dir> [--format md|html|both]
// Loads .superwagui/session.json from the current working directory; with no
// session file, reports a fresh IDLE pipeline.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SpecStore,
  SpecStoreError,
  StatusSchema,
  checkDrift,
  computeCoverage,
  exportDossier,
  loadFacts,
  looksLikeCodeRoot,
  parseCandidates,
  scanRepo,
  verifyStoreSpecs,
} from '@superwagui/spec-core';
import { GATES, GATE_BY_TARGET, evaluateGates } from './gates.js';
import { Pipeline } from './pipeline.js';
import { seedCandidates } from './reverse-seed.js';
import { PIPELINE_STATES, legalNext } from './state-machine.js';
import { validatePlanBinding, validateSpecDrafts } from './spec-binding.js';
import { runVerification } from './verification.js';
import type { PipelineState, TaskBinding } from '@superwagui/core';

const SESSION_RELATIVE = join('.superwagui', 'session.json');

function readJsonFile(file: string): { ok: true; value: unknown } | { ok: false } {
  if (!existsSync(file)) {
    process.stdout.write(`file not found: ${file}\n`);
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch {
    process.stdout.write(`invalid JSON: ${file}\n`);
    return { ok: false };
  }
}

function main(argv: string[]): void {
  const subcommand = argv[0];
  if (subcommand === 'status') {
    const sessionPath = join(process.cwd(), SESSION_RELATIVE);
    const pipeline = existsSync(sessionPath)
      ? Pipeline.load(sessionPath)
      : new Pipeline();
    process.stdout.write(JSON.stringify(pipeline.status(), null, 2) + '\n');
    return;
  }
  if (subcommand === 'validate-specs' || subcommand === 'validate-plan') {
    const file = argv[1];
    if (!file) {
      process.stderr.write(`missing <file.json> argument for ${subcommand}\n`);
      process.exit(2);
    }
    const parsed = readJsonFile(file);
    if (!parsed.ok) process.exit(2);
    if (subcommand === 'validate-plan' && !Array.isArray(parsed.value)) {
      process.stdout.write(`plan file must contain a JSON array of tasks: ${file}\n`);
      process.exit(2);
    }
    const result =
      subcommand === 'validate-specs'
        ? validateSpecDrafts(parsed.value)
        : validatePlanBinding(parsed.value as never[]);
    if (result.ok) {
      process.stdout.write('validation passed\n');
      return;
    }
    for (const error of result.errors) {
      process.stdout.write(`${error}\n`);
    }
    process.exit(1);
  }
  if (subcommand === 'verify') {
    runVerify(argv.slice(1));
    return;
  }
  if (subcommand === 'override') {
    runOverride(argv.slice(1));
    return;
  }
  if (subcommand === 'advance') {
    runAdvance(argv.slice(1));
    return;
  }
  if (subcommand === 'record') {
    runRecord(argv.slice(1));
    return;
  }
  if (subcommand === 'scan') {
    runScan(argv.slice(1));
    return;
  }
  if (subcommand === 'seed') {
    runSeed(argv.slice(1));
    return;
  }
  if (subcommand === 'review') {
    runReview(argv.slice(1));
    return;
  }
  if (subcommand === 'coverage') {
    runCoverage(argv.slice(1));
    return;
  }
  if (subcommand === 'dossier') {
    runDossier(argv.slice(1));
    return;
  }
  process.stderr.write(
    `unknown subcommand: ${subcommand ?? '(none)'} — expected "status", "validate-specs", "validate-plan", "verify", "override", "advance", "record", "scan", "seed", "review", "coverage", or "dossier"\n`,
  );
  process.exit(2);
}

// Flag parsing shared by verify/override: --key value or --key=value.
function parseFlags(args: string[]): { positionals: string[]; flags: Record<string, string> } {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        flags[a.slice(2)] = args[i + 1] ?? '';
        i++;
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function loadSession(): { pipeline: Pipeline; sessionPath: string } {
  const sessionPath = join(process.cwd(), SESSION_RELATIVE);
  const pipeline = existsSync(sessionPath) ? Pipeline.load(sessionPath) : new Pipeline();
  return { pipeline, sessionPath };
}

// Phase 3: run tests + citations + drift with real backends, fold the
// results into the session, print the report, exit 1 when not ok.
function runVerify(args: string[]): void {
  const { positionals, flags } = parseFlags(args);
  if (positionals.length > 0) {
    process.stderr.write(`verify takes no positional arguments (got: ${positionals.join(', ')})\n`);
    process.exit(2);
  }
  const storeRoot = flags['store'];
  const testCmd = flags['test-cmd'] ?? 'pnpm test';
  const { pipeline, sessionPath } = loadSession();

  const report = runVerification({
    runTests: () => {
      try {
        execFileSync(testCmd, { shell: true, stdio: 'pipe' });
        return { passed: true, detail: `test command succeeded: ${testCmd}` };
      } catch (e) {
        const status = (e as { status?: number }).status;
        return { passed: false, detail: `test command failed (exit ${status ?? 'n/a'}): ${testCmd}` };
      }
    },
    verifyCitations: () => {
      if (!storeRoot) {
        return {
          passed: false,
          detail: 'no store root given — citations cannot be verified',
        };
      }
      const store = SpecStore.open(storeRoot);
      const nodes = store.list().map((f) => f.node);
      const { verdicts, passRate } = verifyStoreSpecs(nodes, store.sourceRoot);
      const failing = verdicts.filter((v) => v.status !== 'verified');
      return {
        passed: failing.length === 0 && passRate.total > 0,
        detail: `citations verified ${passRate.passed}/${passRate.total}${
          passRate.total === 0 ? ' (store has no specs)' : ''
        }`,
        failingIds: failing.map((v) => v.specId),
      };
    },
    checkDrift: () => {
      if (!storeRoot) {
        return {
          passed: false,
          detail: 'no store root given — drift cannot be checked',
        };
      }
      const store = SpecStore.open(storeRoot);
      const nodes = store.list().map((f) => f.node);
      const factsPath = join(store.root, 'facts', 'facts.json');
      if (!existsSync(factsPath)) {
        if (!looksLikeCodeRoot(store.sourceRoot)) {
          return {
            passed: false,
            detail: `sourceRoot (${store.sourceRoot}) does not look like a code repo; drift cannot be checked — fix the store sourceRoot or provide a code repo, then re-run verify`,
          };
        }
        scanRepo({ repoRoot: store.sourceRoot, outPath: factsPath, incremental: true });
      }
      const facts = loadFacts(factsPath).facts;
      const drift = checkDrift(nodes, facts, store.sourceRoot);
      return {
        passed: drift.drift.length === 0,
        detail: `drift: ${drift.drift.length} finding(s), ${drift.clean} clean, ${drift.unverifiableIds.length} unverifiable`,
        driftKinds: [...new Set(drift.drift.map((d) => d.kind))],
      };
    },
  });

  pipeline.recordVerification(report);
  pipeline.save(sessionPath);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(report.ok ? 0 : 1);
}

// Phase 3: record a human gate override. Strict by design — gate id must be
// known and by/reason must be non-empty, otherwise exit 2.
function runOverride(args: string[]): void {
  const { positionals, flags } = parseFlags(args);
  const [gate, ...rest] = positionals;
  if (rest.length > 0) {
    process.stderr.write(`override takes exactly one <gate> argument (got extra: ${rest.join(', ')})\n`);
    process.exit(2);
  }
  if (!gate || !(gate in GATES)) {
    process.stderr.write(
      `unknown or missing gate: ${gate ?? '(none)'} — expected one of ${Object.keys(GATES).join(', ')}\n`,
    );
    process.exit(2);
  }
  const by = (flags['by'] ?? '').trim();
  const reason = (flags['reason'] ?? '').trim();
  if (!by || !reason) {
    process.stderr.write('override requires --by <who> and --reason <text> (both non-empty)\n');
    process.exit(2);
  }
  const { pipeline, sessionPath } = loadSession();
  pipeline.addOverride({ gate: gate as keyof typeof GATES, by, reason, at: new Date().toISOString() });
  pipeline.save(sessionPath);
  process.stdout.write(`override recorded: gate=${gate} by=${by} reason=${reason}\n`);
}

// Phase 4: mechanically advance the pipeline state. A new development request
// enters here (IDLE → CLARIFYING) instead of writing code first. With no
// session file a fresh IDLE pipeline is used, then the result is saved.
function runAdvance(args: string[]): void {
  const { positionals } = parseFlags(args);
  const [target] = positionals;
  if (positionals.length !== 1 || !target) {
    process.stderr.write(
      `advance takes exactly one <STATE> argument — expected one of ${PIPELINE_STATES.join(', ')}\n`,
    );
    process.exit(2);
  }
  if (!(PIPELINE_STATES as readonly string[]).includes(target)) {
    process.stderr.write(
      `unknown state: ${target} — legal states: ${PIPELINE_STATES.join(', ')}\n`,
    );
    process.exit(2);
  }
  const { pipeline, sessionPath } = loadSession();
  const result = pipeline.advance(target as PipelineState);
  if (result.ok) {
    pipeline.save(sessionPath);
    const next = pipeline.legalNext;
    process.stdout.write(
      `advanced: ${result.from} → ${result.to}\nlegalNext: ${next.join(', ') || '(terminal)'}\n`,
    );
    return;
  }
  if (result.code === 'ILLEGAL_TRANSITION') {
    process.stdout.write(
      `illegal transition: ${result.message}\ncurrent state: ${result.current}\nlegalNext: ${
        legalNext(result.current).join(', ') || '(terminal)'
      }\n`,
    );
    process.exit(1);
  }
  // GATE_BLOCKED — print the blocking gates with their reasons so a human
  // knows exactly what to fix, or which override to record.
  const gates = GATE_BY_TARGET[target as PipelineState] ?? [];
  const outcomes = evaluateGates(gates, pipeline.context);
  const lines = outcomes
    .map((o, i) => (o.passed ? null : `  ${gates[i]}: ${o.reason ?? 'failed'}`))
    .filter((l): l is string => l !== null);
  process.stdout.write(
    `gate blocked: ${result.message}\ncurrent state: ${result.current}\nblocking gate(s):\n${lines.join('\n')}\n`,
  );
  process.exit(1);
}

// Phase 5: record upstream decisions into the session so the gates that
// consume them (has_approved_design, specs_bound, plan_has_spec_ids,
// review_done) can observe real decisions instead of direct ctx mutation.
// Each target saves the session and prints a one-line summary.
function runRecord(args: string[]): void {
  const { positionals, flags } = parseFlags(args);
  const [what, ...rest] = positionals;
  if (rest.length > 0) {
    process.stderr.write(`record takes exactly one <what> argument (got extra: ${rest.join(', ')})\n`);
    process.exit(2);
  }
  if (!what || !['design', 'specs', 'plan', 'review'].includes(what)) {
    process.stderr.write(
      `unknown or missing record target: ${what ?? '(none)'} — expected "design", "specs", "plan", or "review"\n`,
    );
    process.exit(2);
  }
  const by = (flags['by'] ?? '').trim();
  const { pipeline, sessionPath } = loadSession();

  if (what === 'design') {
    if (!by) {
      process.stderr.write('record design requires --by <who> (non-empty)\n');
      process.exit(2);
    }
    pipeline.recordDesignApproval(by);
    pipeline.save(sessionPath);
    process.stdout.write(`design recorded: approved by=${by}\n`);
    return;
  }

  if (what === 'specs') {
    const ids = (flags['ids'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) {
      process.stderr.write('record specs requires --ids a,b,c (non-empty)\n');
      process.exit(2);
    }
    const storeRoot = flags['store'];
    if (storeRoot) {
      // Verify every id actually exists in the store before binding.
      const known = new Set(SpecStore.open(storeRoot).list().map((f) => f.node.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        process.stdout.write(`unknown spec id(s) in store ${storeRoot}: ${missing.join(', ')}\n`);
        process.exit(1);
      }
    }
    pipeline.bindSpecs(ids, by || undefined);
    pipeline.save(sessionPath);
    process.stdout.write(`specs recorded: ${ids.length} bound${by ? ` by=${by}` : ''}\n`);
    return;
  }

  if (what === 'plan') {
    const file = flags['file'];
    if (!file) {
      process.stderr.write('record plan requires --file <plan.json>\n');
      process.exit(2);
    }
    const parsed = readJsonFile(file);
    if (!parsed.ok) process.exit(2);
    if (!Array.isArray(parsed.value)) {
      process.stdout.write(`plan file must contain a JSON array of tasks: ${file}\n`);
      process.exit(1);
    }
    // knownSpecIds: prefer the store's ids when --store is given, otherwise
    // fall back to the ids already bound in the session (empty = bind first).
    const storeRoot = flags['store'];
    const knownSpecIds = storeRoot
      ? SpecStore.open(storeRoot).list().map((f) => f.node.id)
      : pipeline.context.specIds;
    const tasks = parsed.value as TaskBinding[];
    const result = validatePlanBinding(tasks, knownSpecIds);
    if (!result.ok) {
      for (const error of result.errors) {
        process.stdout.write(`${error}\n`);
      }
      process.exit(1);
    }
    pipeline.setPlan(tasks, by || undefined);
    pipeline.save(sessionPath);
    process.stdout.write(`plan recorded: ${tasks.length} task(s)${by ? ` by=${by}` : ''}\n`);
    return;
  }

  // review
  if (!by) {
    process.stderr.write('record review requires --by <who> (non-empty)\n');
    process.exit(2);
  }
  pipeline.recordReviewDone(by);
  pipeline.save(sessionPath);
  process.stdout.write(`review recorded: done by=${by}\n`);
}

function runScan(args: string[]): void {
  const { positionals, flags } = parseFlags(args);
  const repoRoot = positionals[0];
  if (!repoRoot || positionals.length > 1) {
    process.stderr.write('scan requires exactly one <repo> argument\n');
    process.exit(2);
  }
  if (!looksLikeCodeRoot(repoRoot)) {
    process.stderr.write(
      `warning: ${repoRoot} does not look like a code root (no registered-language source files found)\n`,
    );
  }
  const outPath = flags['out'] ?? join(repoRoot, 'facts', 'facts.json');
  let result;
  try {
    result = scanRepo({ repoRoot, outPath });
  } catch (error) {
    process.stderr.write(`scan failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  process.stdout.write(`scan: ${result.fileCount} file(s), ${result.factCount} fact(s)\n`);
  const languages = Object.entries(result.byLanguage)
    .sort((a, b) => b[1] - a[1])
    .map(([lang, count]) => `${lang}=${count}`)
    .join(', ');
  if (languages) process.stdout.write(`languages: ${languages}\n`);
  const skipped = Object.entries(result.skipped);
  if (skipped.length > 0) {
    process.stdout.write(`skipped: ${skipped.map(([ext, count]) => `${ext}=${count}`).join(', ')}\n`);
  }
  process.stdout.write(`facts written: ${result.outPath}\n`);
}

function runSeed(args: string[]): void {
  const { positionals, flags } = parseFlags(args);
  const file = positionals[0];
  if (!file || positionals.length > 1) {
    process.stderr.write('seed requires exactly one <candidates.json> argument\n');
    process.exit(2);
  }
  const storeRoot = flags['store'];
  if (!storeRoot) {
    process.stderr.write('seed requires --store <root>\n');
    process.exit(2);
  }
  const repoRoot = flags['repo'] ?? process.cwd();
  const parsed = readJsonFile(file);
  if (!parsed.ok) process.exit(2);
  let candidates;
  try {
    candidates = parseCandidates(parsed.value);
  } catch (error) {
    process.stdout.write(`invalid candidates: ${(error as Error).message}\n`);
    process.exit(1);
  }
  const report = seedCandidates(candidates, repoRoot);
  const store = SpecStore.open(storeRoot, { create: true, sourceRoot: repoRoot });
  const by = (flags['by'] ?? '').trim();
  let underReview = 0;
  let unknown = 0;
  for (const seeded of report.seeded) {
    const { created } = store.upsert(seeded.node, {
      body: seeded.candidate.statement,
      ...(by ? { by } : {}),
    });
    if (seeded.status === 'under_review') underReview++;
    else unknown++;
    const detail = seeded.verified ? '' : ' (unverified citation)';
    process.stdout.write(`${created ? 'seeded' : 'updated'} ${seeded.node.id}: ${seeded.status}${detail}\n`);
  }
  process.stdout.write(
    `seed: ${report.passed}/${report.total} citation-verified; ${underReview} under_review, ${unknown} unknown\n`,
  );
}

function runReview(args: string[]): void {
  const { positionals, flags } = parseFlags(args);
  const action = positionals[0];
  if (!action || !['list', 'confirm', 'reject'].includes(action)) {
    process.stderr.write('review requires an action: "list", "confirm <id>", or "reject <id>"\n');
    process.exit(2);
  }
  if (positionals.length > 2) {
    process.stderr.write(`review ${action} takes at most one <id> argument\n`);
    process.exit(2);
  }
  const storeRoot = flags['store'];
  if (!storeRoot) {
    process.stderr.write('review requires --store <root>\n');
    process.exit(2);
  }
  let store;
  try {
    // --repo matters for confirm: the confirmed gate re-verifies citations
    // against the source root, which defaults to the store root.
    const repoRoot = flags['repo'];
    store = SpecStore.open(storeRoot, repoRoot ? { sourceRoot: repoRoot } : {});
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
  if (action === 'list') {
    const status = flags['status'] ?? 'under_review';
    if (!StatusSchema.safeParse(status).success) {
      process.stderr.write(`invalid --status value: ${status}\n`);
      process.exit(2);
    }
    const limit = flags['limit'] === undefined ? 50 : Number(flags['limit']);
    if (!Number.isInteger(limit) || limit <= 0) {
      process.stderr.write('--limit must be a positive integer\n');
      process.exit(2);
    }
    const rows = store
      .list()
      .filter((f) => f.node.status === status)
      .sort((a, b) => a.node.id.localeCompare(b.node.id))
      .slice(0, limit);
    if (rows.length === 0) {
      process.stdout.write(`review queue empty (status=${status})\n`);
      return;
    }
    for (const f of rows) {
      process.stdout.write(`${f.node.id}\t${f.node.status}\t${f.node.title}\n`);
    }
    process.stdout.write(`${rows.length} spec(s) in review queue (status=${status})\n`);
    return;
  }
  const id = positionals[1];
  if (!id) {
    process.stderr.write(`review ${action} requires <id>\n`);
    process.exit(2);
  }
  const by = (flags['by'] ?? '').trim();
  if (!by) {
    process.stderr.write('review requires --by <who>\n');
    process.exit(2);
  }
  const note = (flags['note'] ?? '').trim();
  if (action === 'reject' && !note) {
    process.stderr.write('review reject requires --note <reason>\n');
    process.exit(2);
  }
  const to = action === 'confirm' ? ('confirmed' as const) : ('unknown' as const);
  try {
    store.transition(id, to, { by, ...(note ? { note } : {}) });
  } catch (error) {
    if (error instanceof SpecStoreError && error.code === 'not_found') {
      process.stdout.write(`unknown spec: ${id}\n`);
      process.exit(1);
    }
    if (error instanceof SpecStoreError && error.code === 'transition_rejected') {
      process.stdout.write(`${action} rejected: ${(error as Error).message}\n`);
      process.exit(1);
    }
    throw error;
  }
  process.stdout.write(
    action === 'confirm'
      ? `confirmed: ${id} by=${by}\n`
      : `rejected: ${id} → unknown by=${by}\n`,
  );
}

const COVERAGE_KINDS = ['function', 'macro', 'class'] as const;

function runCoverage(args: string[]): void {
  const { flags } = parseFlags(args);
  const storeRoot = flags['store'];
  const factsPath = flags['facts'];
  if (!storeRoot || !factsPath) {
    process.stderr.write('coverage requires --store <root> and --facts <facts.json>\n');
    process.exit(2);
  }
  const kind = flags['kind'];
  if (kind !== undefined && !(COVERAGE_KINDS as readonly string[]).includes(kind)) {
    process.stderr.write(`invalid --kind value: ${kind} (expected function, macro, or class)\n`);
    process.exit(2);
  }
  let facts;
  try {
    facts = loadFacts(factsPath);
  } catch (error) {
    process.stderr.write(`coverage failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  let store;
  try {
    store = SpecStore.open(storeRoot);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
  const report = computeCoverage(facts.facts, store.list().map((f) => f.node), {
    ...(flags['module'] !== undefined ? { module: flags['module'] } : {}),
    ...(kind !== undefined ? { kind: kind as (typeof COVERAGE_KINDS)[number] } : {}),
  });
  process.stdout.write(
    `coverage: covered ${report.covered} / denominator ${report.denominator} (${report.gaps.length} gap(s))\n`,
  );
  for (const gap of report.gaps.slice(0, 10)) {
    process.stdout.write(`gap: ${gap.path}:${gap.startLine}-${gap.endLine} ${gap.name} (${gap.kind})\n`);
  }
  if (report.gaps.length > 10) {
    process.stdout.write(`... and ${report.gaps.length - 10} more gap(s)\n`);
  }
  for (const [mod, counts] of Object.entries(report.byModule)) {
    process.stdout.write(`byModule: ${mod} ${counts.covered}/${counts.total}\n`);
  }
  if (report.warning) {
    process.stdout.write(`warning: ${report.warning}\n`);
  }
}

function runDossier(args: string[]): void {
  const { flags } = parseFlags(args);
  const storeRoot = flags['store'];
  const outDir = flags['out'];
  if (!storeRoot || !outDir) {
    process.stderr.write('dossier requires --store <root> and --out <dir>\n');
    process.exit(2);
  }
  const format = flags['format'] ?? 'both';
  if (format !== 'md' && format !== 'html' && format !== 'both') {
    process.stderr.write(`invalid --format value: ${format} (expected md, html, or both)\n`);
    process.exit(2);
  }
  let result;
  try {
    result = exportDossier(storeRoot, { outDir, format });
  } catch (error) {
    process.stderr.write(`dossier failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  process.stdout.write(`dossier: ${result.outputs.length} file(s) written to ${outDir}\n`);
  for (const file of result.outputs) {
    process.stdout.write(`output: ${file}\n`);
  }
}

main(process.argv.slice(2));