// Phase 1 status CLI + Phase 2 validation subcommands + Phase 3 verify/override + Phase 4 advance + Phase 5 record + Phase 6 reverse path.
// Usage: npx tsx packages/orchestration/src/cli.ts status
//        npx tsx packages/orchestration/src/cli.ts validate-specs <drafts.json>
//        npx tsx packages/orchestration/src/cli.ts validate-plan <plan.json>
//        npx tsx packages/orchestration/src/cli.ts verify [--store <root>] [--repo <root>] [--test-cmd <cmd>]
//        npx tsx packages/orchestration/src/cli.ts override <gate> --by <who> --reason <text>
//        npx tsx packages/orchestration/src/cli.ts advance <STATE>
//        npx tsx packages/orchestration/src/cli.ts record design --by <who>
//        npx tsx packages/orchestration/src/cli.ts record specs --ids a,b,c [--store <root>]
//        npx tsx packages/orchestration/src/cli.ts record plan --file <plan.json> [--store <root>]
//        npx tsx packages/orchestration/src/cli.ts record review --by <who>
//        npx tsx packages/orchestration/src/cli.ts scan <repo> [--out <facts.json>]
//        npx tsx packages/orchestration/src/cli.ts seed <candidates.json> --store <root> [--repo <repoRoot>] [--by <who>] [--force]
//        npx tsx packages/orchestration/src/cli.ts review list [--store <root>] [--status <status>] [--limit <n>]
//        npx tsx packages/orchestration/src/cli.ts review confirm <id> --store <root> [--repo <repoRoot>] --by <who> [--note <text>]
//        npx tsx packages/orchestration/src/cli.ts review reject <id> --store <root> --by <who> --note <reason>
//        npx tsx packages/orchestration/src/cli.ts coverage --store <root> [--repo <root>] [--facts <facts.json>] [--module <m>] [--kind <k>]
//        npx tsx packages/orchestration/src/cli.ts dossier --store <root> --out <dir> [--format md|html|both]
//        npx tsx packages/orchestration/src/cli.ts doctor [--store <root>] [--repo <root>] [--facts <file>]
//        npx tsx packages/orchestration/src/cli.ts help
// Loads .superwagui/session.json from the current working directory; with no
// session file, reports a fresh IDLE pipeline.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  SpecStore,
  SpecStoreError,
  StatusSchema,
  checkDrift,
  computeCoverage,
  defaultFactsPath,
  exportDossier,
  factsAreStale,
  loadFacts,
  looksLikeCodeRoot,
  newestSourceMtime,
  parseCandidates,
  resolveFactsPath,
  scanRepo,
  verifyStoreSpecs,
} from '@superwagui/spec-core';
import { GATES, GATE_BY_TARGET, OVERRIDABLE_GATES, evaluateGates } from './gates.js';
import { FASTPATH_MIN_REASON, Pipeline } from './pipeline.js';
import { seedCandidates } from './reverse-seed.js';
import { PIPELINE_STATES, legalNext } from './state-machine.js';
import { validatePlanBinding, validateSpecDrafts } from './spec-binding.js';
import { runVerification } from './verification.js';
import type { PipelineState, TaskBinding } from '@superwagui/core';

const SESSION_RELATIVE = join('.superwagui', 'session.json');

/** Subcommand names, in help order. */
const SUBCOMMANDS = [
  'status', 'validate-specs', 'validate-plan', 'verify', 'override', 'advance',
  'record', 'scan', 'seed', 'review', 'coverage', 'dossier', 'fastpath', 'doctor', 'help',
] as const;

/** Known flags per subcommand. parseFlags rejects unknown --flags (W-10)
 *  instead of silently swallowing them. `status`, `validate-specs`,
 *  `validate-plan`, and `help` take positionals only and are not listed. */
const COMMAND_FLAGS: Record<string, readonly string[]> = {
  verify: ['store', 'repo', 'test-cmd', 'facts'],
  override: ['by', 'reason'],
  advance: [],
  record: ['by', 'ids', 'store', 'file'],
  scan: ['out'],
  seed: ['store', 'repo', 'by', 'force'],
  review: ['store', 'repo', 'status', 'limit', 'by', 'note'],
  coverage: ['store', 'repo', 'facts', 'kind', 'module'],
  dossier: ['store', 'out', 'format'],
  fastpath: ['by', 'reason', 'store', 'scope'],
  doctor: ['store', 'repo', 'facts'],
};

const USAGE = `sw — superwagui orchestration CLI

usage: sw <subcommand> [args]

  status                             report pipeline state, legal next, blocked gates
  validate-specs <drafts.json>       validate spec drafts JSON
  validate-plan <plan.json>          validate plan task bindings (structure
                                     only; spec ids are cross-checked at
                                     record plan / gate time)
  verify [--store <r>] [--repo <r>] [--test-cmd <cmd>] [--facts <f>]
                                     run tests + citations + drift gates
                                     (drift facts default: .superwagui/facts.json
                                      under the store's source root, falling back
                                      to the legacy facts/facts.json; missing or
                                      stale facts trigger an automatic rescan)
  override <gate> --by <who> --reason <text>
                                     record a gate override (audit)
  advance <STATE>                    advance pipeline state (gates enforced)
  record design|specs|plan|review    record upstream decisions
  scan <repo> [--out <facts.json>]   extract code facts (default <repo>/.superwagui/facts.json)
  seed <candidates.json> --store <r> [--repo <r>] [--by <who>] [--force]
                                     seed spec candidates into a store
  review list|confirm|reject ...     process the review queue
  fastpath --by <who> --reason <text> [--store <r>] [--scope <f,f>]
                                     record a fast-path decision (strict criteria, audit)
  coverage --store <r> [--repo <r>] [--facts <f>]  spec coverage report (facts default: store source root)
  dossier --store <r> --out <dir>    export the spec store as a dossier
  doctor [--store <r>] [--repo <r>] [--facts <f>]  diagnose session/store/facts health
  help                               show this help
`;

/** Edit distance for near-miss subcommand suggestions. */
function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

/** Suggest the closest known subcommand for a near-miss input (or null). */
function suggestSubcommand(input: string, known: readonly string[] = SUBCOMMANDS): string | null {
  if (!input) return null;
  const prefixed = known.find((c) => c.startsWith(input) && c !== input);
  if (prefixed) return prefixed;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const candidate of known) {
    const distance = editDistance(input, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return bestDistance <= 2 ? best : null;
}

function readJsonFile(file: string): { ok: true; value: unknown } | { ok: false } {
  if (!existsSync(file)) {
    process.stdout.write(`file not found: ${file}\n`);
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    process.stdout.write(`invalid JSON: ${file} (${(error as Error).message})\n`);
    return { ok: false };
  }
}

function main(argv: string[]): void {
  const subcommand = argv[0];
  if (subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
    process.stdout.write(USAGE);
    return;
  }
  if (subcommand === undefined) {
    process.stdout.write(USAGE);
    process.exit(2);
  }
  if (subcommand === 'status') {
    const { pipeline } = loadSession();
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
      // N1: content-validation failure — same exit code as `record plan`.
      process.stdout.write(`plan file must contain a JSON array of tasks: ${file}\n`);
      process.exit(1);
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
  if (subcommand === 'fastpath') {
    runFastpath(argv.slice(1));
    return;
  }
  if (subcommand === 'doctor') {
    runDoctor(argv.slice(1));
    return;
  }
  const suggestion = suggestSubcommand(subcommand);
  process.stderr.write(
    `unknown subcommand: ${subcommand} — expected one of ${SUBCOMMANDS.map((c) => `"${c}"`).join(', ')}` +
    (suggestion ? `\ndid you mean "${suggestion}"?` : '') +
    '\n',
  );
  process.exit(2);
}

// Flag parsing shared by subcommands: --key value or --key=value. When
// `known` is given, unknown --flags are rejected with exit 2 (W-10)
// instead of being silently swallowed into flags.
function parseFlags(
  args: string[],
  known?: readonly string[],
  cmd?: string,
): { positionals: string[]; flags: Record<string, string> } {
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
  if (known) {
    const unknown = Object.keys(flags).filter((k) => !known.includes(k));
    if (unknown.length > 0) {
      const label = cmd ?? 'sw';
      process.stderr.write(
        `${label}: unknown flag${unknown.length > 1 ? 's' : ''} ${unknown.map((u) => `--${u}`).join(', ')}` +
          ` — known flags: ${known.map((k) => `--${k}`).join(', ') || '(none)'}\n`,
      );
      process.exit(2);
    }
  }
  return { positionals, flags };
}

function loadSession(): { pipeline: Pipeline; sessionPath: string } {
  const sessionPath = join(process.cwd(), SESSION_RELATIVE);
  if (!existsSync(sessionPath)) return { pipeline: new Pipeline(), sessionPath };
  try {
    return { pipeline: Pipeline.load(sessionPath), sessionPath };
  } catch (error) {
    process.stderr.write(
      `session file corrupt: ${sessionPath} — ${(error as Error).message}. ` +
      'Fix or delete the file to start a fresh session; run `sw doctor` for diagnostics.\n',
    );
    process.exit(1);
  }
}

// ── shared store-open helper ────────────────────────────────────────────

// m6 fix: consistent store-open error handling — a bad --store value gives a
// clean stderr message + exit 1 instead of a SpecStoreError stack trace.
function openStoreOrExit(root: string): SpecStore {
  try {
    return SpecStore.open(root);
  } catch (error) {
    process.stderr.write(`store open failed: ${root} — ${(error as Error).message}\n`);
    process.exit(1);
  }
}

// ── sw doctor ──────────────────────────────────────────────────────────

function runDoctor(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.doctor, 'doctor');
  if (positionals.length > 0) {
    process.stderr.write(`doctor takes no positional arguments, got: ${positionals.join(', ')}\n`);
    process.exit(2);
  }
  let repoRoot = flags.repo ?? process.cwd();
  // W-8/W-9: resolve the current default first, legacy facts/ as fallback.
  // F5/W-2: once the store section below opens, a bare open honors the
  // persisted sourceRoot — repoRoot/factsPath are re-resolved against it so
  // `sw doctor --store X` checks the code root the store actually references
  // instead of silently falling back to cwd.
  let factsPath = flags.facts ?? resolveFactsPath(repoRoot);
  const lines: string[] = ['sw doctor — pipeline diagnostics'];
  let failures = 0;
  let warnings = 0;
  const ok = (message: string): void => { lines.push(`OK   ${message}`); };
  const warn = (message: string): void => { warnings++; lines.push(`WARN ${message}`); };
  const fail = (message: string): void => { failures++; lines.push(`FAIL ${message}`); };

  // session + gates
  const sessionPath = join(process.cwd(), SESSION_RELATIVE);
  if (!existsSync(sessionPath)) {
    warn('session: no session file in cwd — a fresh IDLE pipeline is assumed; run `sw advance <STATE>` to start work here');
  } else {
    try {
      const status = Pipeline.load(sessionPath).status();
      ok(`session: state=${status.state}, legalNext=${status.legalNext.join(', ') || '(none — terminal state)'}`);
      if (status.blocked.length === 0) {
        ok('gates: no blocked transitions from the current state');
      } else {
        for (const block of status.blocked) {
          for (const gate of block.gates) {
            warn(`gates: ${block.to} blocked by ${gate.id}${gate.reason ? ` — ${gate.reason}` : ''}`);
          }
        }
      }
    } catch (error) {
      fail(`session: corrupt file ${sessionPath} — ${(error as Error).message}. Fix or delete it to start a fresh session.`);
    }
  }

  // spec store
  if (!flags.store) {
    lines.push('SKIP store: pass --store <root> to check the spec store');
  } else {
    try {
      const store = SpecStore.open(flags.store);
      // F5/W-2: prefer the store's (persisted) sourceRoot for facts checks
      // unless --repo explicitly overrides it.
      if (!flags.repo) {
        repoRoot = store.sourceRoot;
        if (!flags.facts) factsPath = resolveFactsPath(repoRoot);
      }
      const nodes = store.list().map((f) => f.node);
      const byStatus = new Map<string, number>();
      for (const node of nodes) byStatus.set(node.status, (byStatus.get(node.status) ?? 0) + 1);
      const counts = [...byStatus.entries()].sort().map(([s, n]) => `${s}=${n}`).join(', ');
      ok(`store: ${nodes.length} spec(s) at ${flags.store}${counts ? ` — ${counts}` : ''}`);
      const unknownCount = byStatus.get('unknown') ?? 0;
      if (unknownCount > 0) {
        warn(`unknown pool: ${unknownCount} unknown spec(s) — rework or delete per docs/specs/11-REVERSE-PATH.md`);
      }
      store.close();
    } catch (error) {
      fail(`store: cannot open ${flags.store} — ${(error as Error).message}`);
    }
  }

  // facts
  if (!existsSync(factsPath)) {
    warn(`facts: ${factsPath} missing — run \`sw scan ${repoRoot}\` if you need coverage/drift`);
  } else {
    try {
      const facts = loadFacts(factsPath);
      ok(`facts: ${facts.fileCount} file(s), ${facts.facts.length} fact(s), generated ${facts.generatedAt}`);
      const newestSource = newestSourceMtime(repoRoot);
      if (newestSource > statSync(factsPath).mtimeMs) {
        warn(`facts: source files under ${repoRoot} are newer than ${factsPath} — facts may be stale; re-run \`sw scan\``);
      }
    } catch (error) {
      fail(`facts: cannot read ${factsPath} — ${(error as Error).message}`);
    }
  }

  lines.push(`summary: ${failures} failure(s), ${warnings} warning(s)`);
  process.stdout.write(lines.join('\n') + '\n');
  process.exit(failures > 0 ? 1 : 0);
}

// Phase 3: run tests + citations + drift with real backends, fold the
// results into the session, print the report, exit 1 when not ok.
function runVerify(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.verify, 'verify');
  if (positionals.length > 0) {
    process.stderr.write(`verify takes no positional arguments (got: ${positionals.join(', ')})\n`);
    process.exit(2);
  }
  const storeRoot = flags['store'];
  const repoRoot = flags['repo'];
  const testCmd = flags['test-cmd'] ?? 'pnpm test';
  const { pipeline, sessionPath } = loadSession();

  // Open the store once for all gates. The tests gate needs the repo root
  // (B-2 fix: run tests in the repo, not in whatever cwd verify was invoked
  // from); citations and drift need the store itself. A bad --store value is
  // remembered and reported cleanly by each gate that needs it (m6).
  let store: SpecStore | undefined;
  let storeOpenFailure: string | undefined;
  if (storeRoot) {
    try {
      store = SpecStore.open(storeRoot, repoRoot ? { sourceRoot: repoRoot } : {});
    } catch (error) {
      storeOpenFailure = (error as Error).message;
    }
  }
  const testsCwd = repoRoot ?? store?.sourceRoot ?? process.cwd();

  const report = runVerification({
    runTests: () => {
      try {
        execFileSync(testCmd, { shell: true, stdio: 'pipe', cwd: testsCwd });
        return { passed: true, detail: `test command succeeded: ${testCmd} (cwd ${testsCwd})` };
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
      if (!store) {
        // m6: a bad --store value fails this gate cleanly instead of
        // crashing the whole verify run with a stack trace.
        return { passed: false, detail: `store open failed: ${storeOpenFailure}` };
      }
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
      if (!store) {
        return { passed: false, detail: `store open failed: ${storeOpenFailure}` };
      }
      const nodes = store.list().map((f) => f.node);
      // W-9: honour --facts; otherwise resolve the facts file against the
      // store's source root (current default, legacy fallback) instead of
      // the store directory.
      const explicitFacts = flags['facts'];
      const factsPath = explicitFacts ? explicitFacts : resolveFactsPath(store.sourceRoot);
      // B-3 fix: rescan when facts are missing OR stale — facts older than
      // the newest source file make digest checks pass against outdated
      // content (false negatives on in-place edits).
      if (factsAreStale(store.sourceRoot, factsPath)) {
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

  store?.close();
  pipeline.recordVerification(report);
  pipeline.save(sessionPath);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(report.ok ? 0 : 1);
}

// Phase 3: record a human gate override. Strict by design — gate id must be
// known and by/reason must be non-empty, otherwise exit 2.
function runOverride(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.override, 'override');
  const [gate, ...rest] = positionals;
  if (rest.length > 0) {
    process.stderr.write(`override takes exactly one <gate> argument (got extra: ${rest.join(', ')})\n`);
    process.exit(2);
  }
  if (!gate || !Object.hasOwn(GATES, gate)) {
    process.stderr.write(
      `unknown or missing gate: ${gate ?? '(none)'} — expected one of ${Object.keys(GATES).join(', ')}\n`,
    );
    process.exit(2);
  }
  if (!(OVERRIDABLE_GATES as readonly string[]).includes(gate)) {
    process.stderr.write(
      `gate "${gate}" is not overridable — only ${(OVERRIDABLE_GATES as readonly string[]).join(', ')} accept human overrides (docs/specs/06 §6.4); fix the failing check instead\n`,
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
  const { positionals } = parseFlags(args, COMMAND_FLAGS.advance, 'advance');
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
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.record, 'record');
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
      const store = openStoreOrExit(storeRoot);
      const known = new Set(store.list().map((f) => f.node.id));
      store.close();
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        process.stdout.write(`unknown spec id(s) in store ${storeRoot}: ${missing.join(', ')}\n`);
        process.exit(1);
      }
    } else {
      // m7: without --store the ids bind unvalidated — say so loudly.
      process.stderr.write(
        'warning: record specs without --store — ids are NOT validated against a spec store\n',
      );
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
    let knownSpecIds: string[];
    if (storeRoot) {
      const store = openStoreOrExit(storeRoot);
      knownSpecIds = store.list().map((f) => f.node.id);
      store.close();
    } else {
      knownSpecIds = pipeline.context.specIds;
      // m7: without --store the plan is validated only against ids bound in
      // this session — which may themselves be unvalidated. Say so loudly.
      process.stderr.write(
        'warning: record plan without --store — spec ids are NOT validated against a spec store\n',
      );
    }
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
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.scan, 'scan');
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
  const outPath = flags['out'] ?? defaultFactsPath(repoRoot);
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
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.seed, 'seed');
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
  // M2 fix: reject candidate ids that SpecNodeSchema would refuse (pattern
  // duplicated from packages/spec-core/src/models/spec.ts SpecNodeSchema.id —
  // orchestration must not modify spec-core). Fail before any write.
  const idPattern = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/;
  const badIds = report.seeded.map((s) => s.node.id).filter((id) => !idPattern.test(id));
  if (badIds.length > 0) {
    for (const id of badIds) {
      process.stdout.write(`invalid candidate id: "${id}" — spec ids must match ${idPattern}\n`);
    }
    process.exit(1);
  }
  let store;
  try {
    store = SpecStore.open(storeRoot, { create: true, sourceRoot: repoRoot });
  } catch (error) {
    process.stderr.write(`seed failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  const by = (flags['by'] ?? '').trim();
  const force = flags['force'] !== undefined;
  let underReview = 0;
  let unknown = 0;
  let skipped = 0;
  let failed = 0;
  for (const seeded of report.seeded) {
    // M2 fix: a mechanical re-run must never silently revert a human's
    // confirmation. confirmed specs are skipped unless --force is explicit.
    const existing = store.get(seeded.node.id);
    if (existing?.status === 'confirmed' && !force) {
      skipped++;
      process.stdout.write(
        `skipped ${seeded.node.id}: confirmed — not re-seeded (use the review flow to change it, or pass --force)\n`,
      );
      continue;
    }
    if (existing?.status === 'confirmed') {
      process.stdout.write(`force re-seed ${seeded.node.id}: confirmed -> ${seeded.status}\n`);
    }
    try {
      const { created } = store.upsert(seeded.node, {
        body: seeded.candidate.statement,
        ...(by ? { by } : {}),
      });
      if (seeded.status === 'under_review') underReview++;
      else unknown++;
      const detail = seeded.verified ? '' : ' (unverified citation)';
      process.stdout.write(`${created ? 'seeded' : 'updated'} ${seeded.node.id}: ${seeded.status}${detail}\n`);
    } catch (error) {
      // M2 fix: store failures (illegal transition, invalid node) are reported
      // per candidate and never crash with a raw stack trace.
      failed++;
      process.stdout.write(`seed failed ${seeded.node.id}: ${(error as Error).message}\n`);
    }
  }
  const extras = [
    skipped > 0 ? `${skipped} skipped (confirmed)` : '',
    failed > 0 ? `${failed} failed` : '',
  ].filter(Boolean);
  process.stdout.write(
    `seed: ${report.passed}/${report.total} citation-verified; ${underReview} under_review, ${unknown} unknown${extras.length > 0 ? `; ${extras.join(', ')}` : ''}\n`,
  );
  if (failed > 0) process.exit(1);
}

function runReview(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.review, 'review');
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
  const { flags } = parseFlags(args, COMMAND_FLAGS.coverage, 'coverage');
  const storeRoot = flags['store'];
  if (!storeRoot) {
    process.stderr.write('coverage requires --store <root>\n');
    process.exit(2);
  }
  const kind = flags['kind'];
  if (kind !== undefined && !(COVERAGE_KINDS as readonly string[]).includes(kind)) {
    process.stderr.write(`invalid --kind value: ${kind} (expected function, macro, or class)\n`);
    process.exit(2);
  }
  // Open the store first: a bare open honors the persisted sourceRoot (W-2),
  // and facts resolve against --repo ?? store sourceRoot (W-9/F5 pattern),
  // so --facts is now optional like verify/doctor.
  let store;
  try {
    store = SpecStore.open(storeRoot);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
  const factsPath = flags['facts'] ?? resolveFactsPath(flags['repo'] ?? store.sourceRoot);
  let facts;
  try {
    facts = loadFacts(factsPath);
  } catch (error) {
    process.stderr.write(`coverage failed: ${(error as Error).message}\n`);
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
  const { flags } = parseFlags(args, COMMAND_FLAGS.dossier, 'dossier');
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

// Phase 7: fast-path decision recording (docs/specs/03 §3.3).
// Strict criteria: a durable reason (>= 10 chars) is always required; when a
// store is given, --scope must name the touched files and none of them may
// intersect cited spec sources — otherwise the change is not "very small
// with minimal behavioural impact" and the normal flow applies.
// (FASTPATH_MIN_REASON is imported from pipeline.js — the API enforces the
// same minimum, audit finding m8.)

function runFastpath(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.fastpath, 'fastpath');
  if (positionals.length > 0) {
    process.stderr.write(`fastpath takes no positional arguments, got: ${positionals.join(', ')}\n`);
    process.exit(2);
  }
  const by = (flags['by'] ?? '').trim();
  const reason = (flags['reason'] ?? '').trim();
  const storeRoot = flags['store'];
  const scopeRaw = (flags['scope'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!by) {
    process.stderr.write('fastpath requires --by <who> (non-empty)\n');
    process.exit(2);
  }
  if (reason.length < FASTPATH_MIN_REASON) {
    process.stderr.write(
      `fastpath requires --reason "<text>" of at least ${FASTPATH_MIN_REASON} characters (got ${reason.length}) — fast path is for very small, minimal-behaviour changes only\n`,
    );
    process.exit(2);
  }
  if (storeRoot && scopeRaw.length === 0) {
    process.stderr.write(
      'fastpath with --store requires --scope <file,file> — the touched files must not intersect cited spec sources\n',
    );
    process.exit(2);
  }
  if (storeRoot && scopeRaw.length > 0) {
    const normalize = (p: string): string => p.replace(/^\.\//, '').replace(/^\//, '');
    const store = openStoreOrExit(storeRoot);
    const cited = new Set<string>();
    for (const f of store.list()) {
      for (const s of f.node.sources) cited.add(normalize(s.path));
    }
    store.close();
    const hits = scopeRaw.map(normalize).filter((p) => cited.has(p));
    if (hits.length > 0) {
      process.stdout.write(
        `fastpath refused: scope intersects cited spec source(s): ${hits.join(', ')} — use the normal flow (docs/specs/03 §3.3)\n`,
      );
      process.exit(1);
    }
  }
  const { pipeline, sessionPath } = loadSession();
  pipeline.recordFastpath(by, reason, scopeRaw.length > 0 ? scopeRaw : null);
  pipeline.save(sessionPath);
  process.stdout.write(
    `fastpath recorded: by=${by} scope=${scopeRaw.length > 0 ? scopeRaw.length + ' file(s)' : '(none)'} — remember: tests + drift/citation checks still run before finishing (sw verify)\n`,
  );
}

main(process.argv.slice(2));