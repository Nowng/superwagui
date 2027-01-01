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
//        npx tsx packages/orchestration/src/cli.ts seed <candidates.json> [--store <root>] [--repo <repoRoot>] [--by <who>] [--force]
//        npx tsx packages/orchestration/src/cli.ts review list [--store <root>] [--status <status>] [--limit <n>]
//        npx tsx packages/orchestration/src/cli.ts review confirm <id> [--store <root>] [--repo <repoRoot>] --by <who> [--note <text>]
//        npx tsx packages/orchestration/src/cli.ts review reject <id> [--store <root>] --by <who> --note <reason>
//        npx tsx packages/orchestration/src/cli.ts coverage [--store <root>] [--repo <root>] [--facts <facts.json>] [--module <m>] [--kind <k>]
//        npx tsx packages/orchestration/src/cli.ts dossier [--store <root>] --out <dir> [--format md|html|both]
//        npx tsx packages/orchestration/src/cli.ts doctor [--store <root>] [--repo <root>] [--facts <file>]
//        npx tsx packages/orchestration/src/cli.ts help
// --store is optional everywhere: it is the project root (the directory
// containing .superwagui/). When omitted, the project root is discovered by
// walking up from the current directory. Loads .superwagui/session.json from
// the discovered project root; with no session file, reports a fresh IDLE
// pipeline.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  SpecStore,
  SpecStoreError,
  StatusSchema,
  computeCoverage,
  defaultFactsPath,
  exportDossier,
  factsMigrationHint,
  loadFacts,
  looksLikeCodeRoot,
  markdownToSpec,
  newestSourceMtime,
  parseCandidates,
  repairSpecStore,
} from '@superwagui/spec-core';
import {
  GATES,
  GATE_BY_TARGET,
  OVERRIDABLE_GATES,
  PIPELINE_STATES,
  PROJECT_MARKER,
  Pipeline,
  NoPlanError,
  PlanCoverage,
  SpecService,
  discoverProjectRoot,
  evaluateGates,
  findMarkerAncestor,
  legalNext,
  runVerification,
  validatePlanBinding,
  validateSpecDrafts,
} from '@superwagui/app-service';
import { seedCandidates } from './reverse-seed.js';
import { SUPERWAGUI_VERSION } from '@superwagui/core';
import type { PipelineState, TaskBinding } from '@superwagui/core';

const SESSION_RELATIVE = join('.superwagui', 'session.json');

/** Subcommand names, in help order. */
const SUBCOMMANDS = [
  'status', 'validate-specs', 'validate-plan', 'verify', 'override', 'advance',
  'record', 'plan', 'scan', 'seed', 'review', 'coverage', 'dossier', 'doctor', 'repair', 'version', 'help',
] as const;

/** Known flags per subcommand. parseFlags rejects unknown --flags (W-10)
 *  instead of silently swallowing them. `status`, `validate-specs`,
 *  `validate-plan`, and `help` take positionals only and are not listed.
 *  v1.8 WS5: session commands (status/advance/override/verify/record/plan)
 *  accept `store` as their project-root selector but NOT `repo` — `repo`
 *  selects the source tree for store/facts commands only. */
const COMMAND_FLAGS: Record<string, readonly string[]> = {
  status: ['store'],
  verify: ['store', 'repo', 'test-cmd', 'facts'],
  override: ['by', 'reason', 'store'],
  advance: ['store'],
  record: ['by', 'ids', 'store', 'file'],
  plan: ['store'],
  scan: ['out'],
  seed: ['store', 'repo', 'by', 'force'],
  review: ['store', 'repo', 'status', 'limit', 'by', 'note', 'from', 'json'],
  coverage: ['store', 'repo', 'facts', 'kind', 'module', 'limit', 'all'],
  dossier: ['store', 'out', 'format'],
  doctor: ['store', 'repo', 'facts'],
  repair: ['store', 'fix'],
};

const USAGE = `spwg — superwagui orchestration CLI

usage: spwg <subcommand> [args]

  status                             report pipeline state, legal next, blocked gates
  validate-specs <drafts.json>       validate spec drafts JSON
  validate-plan <plan.json>          validate plan task bindings (structure
                                     only; spec ids are cross-checked at
                                     record plan / gate time)
  verify [--store <r>] [--repo <r>] [--test-cmd <cmd>] [--facts <f>]
                                     run tests + citations + drift gates
                                     (drift facts default: .superwagui/facts.json
                                      under the store's source root; missing or
                                      stale facts trigger an automatic rescan)
  override <gate> --by <who> --reason <text>
                                     record a gate override (audit)
  advance <STATE>                    advance pipeline state (gates enforced)
  record design|specs|plan|review    record upstream decisions
  plan coverage [--store <r>]         plan↔spec traceability (unbound specs by status, orphaned refs)
  scan <repo> [--out <facts.json>]   extract code facts from <repo>; the target
                                     dir is a positional argument (scan is the
                                     one command that takes its target via a
                                     positional, not --store — see A3); output
                                     defaults to <repo>/.superwagui/facts.json
  seed <candidates.json> [--store <r>] [--repo <r>] [--by <who>] [--force]
                                     seed spec candidates into a store
  review list|confirm|reject ...     process the review queue
  coverage [--store <r>] [--repo <r>] [--facts <f>]  spec coverage report (facts default: store source root)
  dossier [--store <r>] --out <dir>    export the spec store as a dossier
  doctor [--store <r>] [--repo <r>] [--facts <f>]  diagnose session/store/facts health
  repair [--store <r>] [--fix]       diagnose the malformed spec files the store
                                     skipped (B2); --fix applies the safe auto-repair
  version                            print the superwagui version
  help                               show this help

--store <r> is optional everywhere: it is the project root (the directory
containing .superwagui/). When omitted, the project root is discovered by
walking up from the current directory.

Spec lifecycle: generated → under_review → confirmed → superseded. A seeded
spec enters under_review (citation-verified) or unknown (rework pool);
\`review confirm\` promotes under_review → confirmed; \`review supersede <id>\`
opens a NEW under_review spec and marks the old one superseded (terminal,
auditable). Details: docs/specs/11-REVERSE-PATH.md.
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
  if (subcommand === 'version' || subcommand === '--version' || subcommand === '-V') {
    process.stdout.write(`${SUPERWAGUI_VERSION}\n`);
    return;
  }
  if (subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
    process.stdout.write(USAGE);
    return;
  }
  if (subcommand === undefined) {
    process.stdout.write(USAGE);
    process.exit(2);
  }
  if (subcommand === 'status') {
    const { positionals, flags } = parseFlags(argv.slice(1), COMMAND_FLAGS.status, 'status');
    assertStoreRoot(flags['store'], 'status');
    if (positionals.length > 0) {
      process.stderr.write(`status takes no positional arguments, got: ${positionals.join(', ')}\n`);
      process.exit(2);
    }
    const { pipeline } = loadSession({ storeRoot: flags['store'] });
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
  if (subcommand === 'plan') {
    runPlan(argv.slice(1));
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
  if (subcommand === 'doctor') {
    runDoctor(argv.slice(1));
    return;
  }
  if (subcommand === 'repair') {
    runRepair(argv.slice(1));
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
      const label = cmd ?? 'spwg';
      process.stderr.write(
        `${label}: unknown flag${unknown.length > 1 ? 's' : ''} ${unknown.map((u) => `--${u}`).join(', ')}` +
          ` — known flags: ${known.map((k) => `--${k}`).join(', ') || '(none)'}\n`,
      );
      process.exit(2);
    }
  }
  return { positionals, flags };
}

function loadSession(opts: { storeRoot?: string; cmd?: string; writeIntent?: boolean } = {}): {
  pipeline: Pipeline;
  sessionPath: string;
  root: string;
  created: boolean;
} {
  // v1.8 WS1: the session root is the explicit --store when given, otherwise the
  // discovered project root (walk-up from cwd). Previously every session
  // command resolved the session at discoverProjectRoot() and ignored --store,
  // so `spwg advance CLARIFYING --store <root>` silently loaded a fresh IDLE
  // session at the walked-up root instead of <root>/.superwagui/session.json.
  const root = opts.storeRoot ?? discoverProjectRoot();
  const sessionPath = join(root, SESSION_RELATIVE);
  if (!existsSync(sessionPath)) {
    // v1.8 Q3: warn-and-continue — a missing session means a NEW one would be
    // created. That is benign for read-only/advance, but a state write
    // (record design/specs/plan/review, override) can silently clobber or
    // orphan a session at the intended root, so it gets a louder warning.
    const where = opts.storeRoot ? `--store ${opts.storeRoot}` : 'the discovered project root';
    if (opts.writeIntent) {
      process.stderr.write(
        `\u26a0\ufe0f  WARNING: no pipeline session at ${sessionPath} (${where}). A NEW session will be ` +
          `created here and the command will WRITE pipeline state to it. If this is not the ` +
          `intended project root, ABORT now and re-run with the correct --store <root>.\n`,
      );
    } else {
      process.stderr.write(
        `warning: no pipeline session at ${sessionPath} (${where}) — a fresh IDLE session is assumed.\n`,
      );
    }
    return { pipeline: new Pipeline(), sessionPath, root, created: true };
  }
  try {
    return { pipeline: Pipeline.load(sessionPath), sessionPath, root, created: false };
  } catch (error) {
    process.stderr.write(
      `session file corrupt: ${sessionPath} — ${(error as Error).message}. ` +
      'Fix or delete the file to start a fresh session; run `spwg doctor` for diagnostics.\n',
    );
    process.exit(1);
  }
}

// v1.8 WS5: commands that operate on the pipeline session (not the spec store)
// accept --store as their project-root selector. They intentionally do NOT
// accept --repo — that flag selects the source tree for store/facts commands
// (scan/seed/coverage/verify) and is meaningless for session commands.
// parseFlags rejects unknown flags, so --repo on a session command fails loudly
// with the known-flag list instead of being silently ignored.
const SESSION_COMMANDS = new Set(['status', 'advance', 'override', 'verify', 'record', 'plan']);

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

// ── fail-fast store-root validation (cli.store-root.fail-fast) ──────────

// An explicit --store must be a project root (the directory containing
// .superwagui/). When it is not but an ancestor IS, the caller pointed at a
// subdirectory (e.g. .superwagui/specs) — exit 2 with a hint naming the
// ancestor root BEFORE any session load, store write, or gate run. Previously
// such a path silently loaded/created a nested junk session under the
// subdirectory. Discovered default roots (storeRoot undefined) are never
// rejected; a path with no marker ancestor passes through to the command's
// own store error.
function assertStoreRoot(storeRoot: string | undefined, cmd: string): void {
  if (storeRoot === undefined) return;
  const resolved = resolve(storeRoot);
  if (existsSync(join(resolved, PROJECT_MARKER))) return;
  const ancestor = findMarkerAncestor(resolved);
  if (ancestor === null) return;
  process.stderr.write(
    `${cmd}: --store ${storeRoot} is not a project root (no ${PROJECT_MARKER}/ directory here), ` +
      `but ${ancestor} is — re-run with --store ${ancestor} or run from inside it.\n`,
  );
  process.exit(2);
}

// ── spwg doctor ──────────────────────────────────────────────────────────

function runDoctor(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.doctor, 'doctor');
  assertStoreRoot(flags['store'], 'doctor');
  if (positionals.length > 0) {
    process.stderr.write(`doctor takes no positional arguments, got: ${positionals.join(', ')}\n`);
    process.exit(2);
  }
  let repoRoot = flags.repo ?? process.cwd();
  // v1.1 WS0: facts resolve ONLY at the current default — the legacy
  // facts/facts.json fallback is retired (a migration hint is printed instead).
  // F5/W-2: once the store section below opens, a bare open honors the
  // persisted sourceRoot — repoRoot/factsPath are re-resolved against it so
  // `spwg doctor --store X` checks the code root the store actually references
  // instead of silently falling back to cwd.
  let factsPath = flags.facts ?? defaultFactsPath(repoRoot);
  const lines: string[] = ['spwg doctor — pipeline diagnostics'];
  let failures = 0;
  let warnings = 0;
  const ok = (message: string): void => { lines.push(`OK   ${message}`); };
  const warn = (message: string): void => { warnings++; lines.push(`WARN ${message}`); };
  const fail = (message: string): void => { failures++; lines.push(`FAIL ${message}`); };

  // session + gates — v1.8 WS1/T2: the session root honors --store (the same
  // root the store section below opens), not a bare walk-up from cwd. Previously
  // `spwg doctor --store X` reported the session at the discovered root while
  // the store section checked X — the two disagreed. repoRoot is set below from
  // flags.repo ?? cwd, so the session root is resolved the same way here.
  const sessionRoot = flags.store ?? repoRoot;
  const sessionPath = join(sessionRoot, SESSION_RELATIVE);
  if (!existsSync(sessionPath)) {
    warn(`session: no session file at ${sessionRoot} — a fresh IDLE pipeline is assumed; run \`spwg advance <STATE>\` to start work here`);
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

  // spec store — v1.2 WS3: --store is optional; the default is the discovered
  // project root (walk-up from cwd), and SpecStore.open resolves
  // <projectRoot>/.superwagui/specs itself.
  const storeTarget = flags.store ?? discoverProjectRoot();
  try {
    const store = SpecStore.open(storeTarget);
    // F5/W-2: prefer the store's (persisted) sourceRoot for facts checks
    // unless --repo explicitly overrides it.
    if (!flags.repo) {
      repoRoot = store.sourceRoot;
      if (!flags.facts) factsPath = defaultFactsPath(repoRoot);
    }
    const nodes = store.list().map((f) => f.node);
    const byStatus = new Map<string, number>();
    for (const node of nodes) byStatus.set(node.status, (byStatus.get(node.status) ?? 0) + 1);
    const counts = [...byStatus.entries()].sort().map(([s, n]) => `${s}=${n}`).join(', ');
    ok(`store: ${nodes.length} spec(s) at ${storeTarget}${counts ? ` — ${counts}` : ''}`);
    const idx = store.indexState;
    if (idx?.state === 'loaded') {
      ok('index: index.db loaded — query/search filter via the SQLite index');
    } else if (idx) {
      warn(`index: ${idx.reason}`);
    }
    const unknownCount = byStatus.get('unknown') ?? 0;
    if (unknownCount > 0) {
      warn(`unknown pool: ${unknownCount} unknown spec(s) — rework or delete per docs/specs/11-REVERSE-PATH.md`);
    }
    store.close();
  } catch (error) {
    if (flags.store) {
      fail(`store: cannot open ${storeTarget} — ${(error as Error).message}`);
    } else {
      // No explicit --store: a missing store is informational, not a failure.
      lines.push(`SKIP store: no .superwagui/specs/ at ${storeTarget} — run \`spwg seed\` / \`spwg review\` to create one, or pass --store <projectRoot>`);
    }
  }

  // v1.2 WS6 (OBS-E): legacy state detection — warn only, never auto-move.
  const waguiLegacy = join(repoRoot, '.wagui');
  if (existsSync(waguiLegacy)) {
    warn('legacy wagui state found at .wagui/ — superwagui uses .superwagui/; migrate manually or ignore');
  }
  const doubleSpecs = join(repoRoot, '.superwagui', 'specs', 'specs');
  if (existsSync(doubleSpecs)) {
    warn('double-specs residue (from the pre-1.2 default) — run: mv .superwagui/specs .superwagui/specs-old && mv .superwagui/specs-old/specs .superwagui/specs');
  }

  // facts
  // v1.1 WS0: when only the legacy facts file exists, print a migration
  // hint (recommending `spwg scan`) without reading or moving the legacy file.
  const migrationHint = flags.facts ? null : factsMigrationHint(repoRoot, `\`spwg scan ${repoRoot}\``);
  if (migrationHint) {
    warn(`facts: ${migrationHint}`);
  } else if (!existsSync(factsPath)) {
    warn(`facts: ${factsPath} missing — run \`spwg scan ${repoRoot}\` if you need coverage/drift`);
  } else {
    try {
      const facts = loadFacts(factsPath);
      ok(`facts: ${facts.fileCount} file(s), ${facts.facts.length} fact(s), generated ${facts.generatedAt}`);
      const newestSource = newestSourceMtime(repoRoot);
      if (newestSource > statSync(factsPath).mtimeMs) {
        warn(`facts: source files under ${repoRoot} are newer than ${factsPath} — facts may be stale; re-run \`spwg scan\``);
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
// ── spwg repair ──────────────────────────────────────────────────────────

// v1.6 B2③: diagnose (and optionally repair) the malformed spec files that the
// store skipped during load (see B2). Read-only by default; --fix applies the
// safe auto-repair (derive a missing/empty spec id from the filename) and
// reloads. Mirrors the MCP swg_repair tool.
function runRepair(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.repair, 'repair');
  assertStoreRoot(flags['store'], 'repair');
  if (positionals.length > 0) {
    process.stderr.write(`repair takes no positional arguments, got: ${positionals.join(', ')}\n`);
    process.exit(2);
  }
  // v1.6: --store is optional — the default is the discovered project root.
  const storeRoot = flags['store'] ?? discoverProjectRoot();
  const store = openStoreOrExit(storeRoot);
  const fix = flags['fix'] !== undefined;
  let report;
  try {
    report = repairSpecStore(store, { fix });
  } catch (error) {
    process.stderr.write(`repair failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  if (report.scanned === 0) {
    process.stdout.write('repair: no malformed spec files — store is clean\n');
    return;
  }
  process.stdout.write(
    `repair: ${report.scanned} malformed spec file(s) — ` +
      `${report.repaired.length} repaired, ${report.remaining.length} remaining\n`,
  );
  for (const issue of report.issues) {
    const tag = report.repaired.includes(issue.path) ? 'fixed' : issue.fixable ? 'fixable' : 'manual';
    process.stdout.write(`  [${tag}] ${issue.path}\n    problem: ${issue.problem}\n    fix: ${issue.suggestion}\n`);
  }
  if (!fix && report.issues.some((i) => i.fixable)) {
    process.stdout.write('\nre-run with --fix to apply the safe auto-repair\n');
  }
  if (report.remaining.length > 0) process.exit(1);
}

function runVerify(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.verify, 'verify');
  assertStoreRoot(flags['store'], 'verify');
  if (positionals.length > 0) {
    process.stderr.write(`verify takes no positional arguments (got: ${positionals.join(', ')})\n`);
    process.exit(2);
  }
  const repoRoot = flags['repo'];
  const testCmd = flags['test-cmd'] ?? 'pnpm test';
  // v1.8 WS1/T3: verify's session commands honor --store for the session root
  // (the store root itself is resolved a few lines below from the same flag).
  const { pipeline, sessionPath } = loadSession({ storeRoot: flags['store'] });

  // Open the store once for all gates. The tests gate needs the repo root
  // (B-2 fix: run tests in the repo, not in whatever cwd verify was invoked
  // from); citations and drift need the store itself. v1.2 WS3: --store is
  // optional — the default is the discovered project root (walk-up from
  // cwd). A bad explicit --store value is remembered and reported cleanly by
  // each gate that needs it (m6); when discovery finds no store, storeRoot
  // stays undefined and the store-dependent gates report `no spec store found`.
  const discoveredRoot = discoverProjectRoot();
  let storeRoot: string | undefined = flags['store'];
  let store: SpecStore | undefined;
  let storeOpenFailure: string | undefined;
  try {
    store = SpecStore.open(storeRoot ?? discoveredRoot, repoRoot ? { sourceRoot: repoRoot } : {});
    storeRoot = storeRoot ?? discoveredRoot;
  } catch (error) {
    if (storeRoot) storeOpenFailure = (error as Error).message;
  }
  const testsCwd = repoRoot ?? store?.sourceRoot ?? process.cwd();
  // v1.1 WS1/T5: the verify gates + facts resolution live in the shared
  // SpecService; the store lifecycle (open/close, m6 failure capture) and
  // output formatting stay with the CLI.
  const service = new SpecService(store ? { store } : {});

  const report = runVerification({
    // v1.1 WS1/T5: the tests gate itself lives in SpecService.
    runTests: () => service.testsGate(testCmd, testsCwd),
    verifyCitations: () => {
      if (!storeRoot) {
        return {
          passed: false,
          detail: `no spec store found at ${discoveredRoot} — citations cannot be verified (pass --store <projectRoot>)`,
        };
      }
      if (!store) {
        // m6: a bad --store value fails this gate cleanly instead of
        // crashing the whole verify run with a stack trace.
        return { passed: false, detail: `store open failed: ${storeOpenFailure}` };
      }
      // v1.1 WS1/T5: the citations gate itself lives in SpecService.
      return service.citationsGate();
    },
    checkDrift: () => {
      if (!storeRoot) {
        return {
          passed: false,
          detail: `no spec store found at ${discoveredRoot} — drift cannot be checked (pass --store <projectRoot>)`,
        };
      }
      if (!store) {
        return { passed: false, detail: `store open failed: ${storeOpenFailure}` };
      }
      // v1.1 WS0: surface a migration hint when only the legacy facts file
      // exists — warn before any auto-rescan side effect (order preserved).
      const hint = flags['facts']
        ? null
        : service.migrationHint(store.sourceRoot, `\`spwg scan ${store.sourceRoot}\``);
      if (hint) process.stderr.write(`warning: ${hint}\n`);
      // v1.1 WS1/T5: W-9 path resolution + the B-3 stale auto-rescan live in
      // SpecService.driftGate; this gate only formats the outcome.
      const { report } = service.driftGate({
        ...(flags['facts'] ? { factsPath: flags['facts'] } : {}),
      });
      if (!report) {
        return {
          passed: false,
          detail: `sourceRoot (${store.sourceRoot}) does not look like a code repo; drift cannot be checked — fix the store sourceRoot or provide a code repo, then re-run verify`,
        };
      }
      return {
        passed: report.drift.length === 0,
        detail: `drift: ${report.drift.length} finding(s), ${report.clean} clean, ${report.unverifiableIds.length} unverifiable`,
        driftKinds: [...new Set(report.drift.map((d) => d.kind))],
      };
    },
    // v1.2 WS4 OBS-A: pass the session's overrides for annotation only —
    // verify stays purely diagnostic; consumption stays at `advance`.
  }, pipeline.context.overrides);

  store?.close();
  if (store) {
    pipeline.recordVerification(report);
    pipeline.save(sessionPath);
  } else {
    // cli.verify.no-session-on-store-failure: when the store could not be
    // opened, the verification fold belongs to no session — creating or
    // modifying a session file here would persist state the run could not
    // fully evaluate. The stdout JSON report is the source of truth.
    process.stderr.write(
      'warning: the spec store could not be opened — verification results were not recorded ' +
        'to the pipeline session; the JSON report on stdout is the source of truth for this run.\n',
    );
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(report.ok ? 0 : 1);
}

// Phase 3: record a human gate override. Strict by design — gate id must be
// known and by/reason must be non-empty, otherwise exit 2.
function runOverride(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.override, 'override');
  assertStoreRoot(flags['store'], 'override');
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
  const { pipeline, sessionPath } = loadSession({ storeRoot: flags['store'], cmd: 'override', writeIntent: true });
  pipeline.addOverride({ gate: gate as keyof typeof GATES, by, reason, at: new Date().toISOString() });
  pipeline.save(sessionPath);
  process.stdout.write(`override recorded: gate=${gate} by=${by} reason=${reason}\n`);
}

// Phase 4: mechanically advance the pipeline state. A new development request
// enters here (IDLE → CLARIFYING) instead of writing code first. With no
// session file a fresh IDLE pipeline is used, then the result is saved.
function runAdvance(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.advance, 'advance');
  assertStoreRoot(flags['store'], 'advance');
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
  const { pipeline, sessionPath } = loadSession({ storeRoot: flags['store'] });
  // v1.6 B2②: block the advance when the spec store has files that failed to
  // load, so a corrupted store can't silently pass the pipeline gate. Repair
  // first with `spwg repair` (or `spwg repair --fix`).
  // v1.8 WS1: honor --store so the gate checks the same store the session was
  // resolved against (previously it always checked discoverProjectRoot()).
  try {
    const loadWarnings = SpecStore.open(flags['store'] ?? discoverProjectRoot()).loadWarnings;
    if (loadWarnings.length > 0) {
      process.stderr.write(
        `pipeline advance blocked: ${loadWarnings.length} spec file(s) failed to load — ` +
          `run \`spwg repair\` first:\n` +
          loadWarnings.map((w) => `  - ${w.path}: ${w.reason}`).join('\n') + '\n',
      );
      process.exit(1);
    }
  } catch {
    // If the store can't be opened at all there are no load warnings to gate on;
    // let the advance proceed (store health is diagnosed by `spwg doctor`).
  }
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
  assertStoreRoot(flags['store'], 'record');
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
  // v1.8 WS1/T2 + Q3: record writes pipeline state, so the session root honors
  // --store and a missing session triggers the louder write-intent warning.
  const { pipeline, sessionPath } = loadSession({ storeRoot: flags['store'], cmd: 'record', writeIntent: true });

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
    // v1.2 WS3: --store is optional — the default is the discovered project
    // root (walk-up from cwd). An explicit --store that fails to open is still
    // a hard error (m6); when discovery finds no store, ids bind unvalidated
    // and we say so loudly (m7).
    const explicitStore = flags['store'];
    const storeRoot = explicitStore ?? discoverProjectRoot();
    let store: SpecStore | undefined;
    if (explicitStore) {
      store = openStoreOrExit(storeRoot);
    } else {
      try {
        store = SpecStore.open(storeRoot);
      } catch {
        store = undefined;
      }
    }
    if (store) {
      // Verify every id actually exists in the store before binding.
      const known = new Set(store.list().map((f) => f.node.id));
      store.close();
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        process.stdout.write(`unknown spec id(s) in store ${storeRoot}: ${missing.join(', ')}\n`);
        process.exit(1);
      }
    } else {
      // m7: without a store the ids bind unvalidated — say so loudly.
      process.stderr.write(
        'warning: no spec store found at the project root — ids are NOT validated against a spec store\n',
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
    // v1.2 WS3: --store is optional — the default is the discovered project
    // root (walk-up from cwd). Explicit --store stays a hard error when it
    // fails (m6); discovery without a store falls back to session-bound ids.
    const explicitStore = flags['store'];
    const storeRoot = explicitStore ?? discoverProjectRoot();
    let knownSpecIds: string[];
    let store: SpecStore | undefined;
    if (explicitStore) {
      store = openStoreOrExit(storeRoot);
    } else {
      try {
        store = SpecStore.open(storeRoot);
      } catch {
        store = undefined;
      }
    }
    if (store) {
      knownSpecIds = store.list().map((f) => f.node.id);
      store.close();
    } else {
      knownSpecIds = pipeline.context.specIds;
      // m7: without a store the plan is validated only against ids bound in
      // this session — which may themselves be unvalidated. Say so loudly.
      process.stderr.write(
        'warning: no spec store found at the project root — spec ids are NOT validated against a spec store\n',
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

// ── spwg plan ────────────────────────────────────────────────────────────

// v1.1 WS4/T11: plan↔spec traceability. Formatting lives here; the report
// itself comes from the shared PlanCoverage service (v1-1.ws4.plan-coverage).
function runPlan(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.plan, 'plan');
  assertStoreRoot(flags['store'], 'plan');
  const action = positionals[0];
  if (action !== 'coverage' || positionals.length > 1) {
    process.stderr.write('plan requires an action: "coverage"\n');
    process.exit(2);
  }
  // Loud-failure first (v1-1.ws4.coverage-loud-failure): an empty plan is
  // rejected before any store resolution, with the shared service's message.
  // v1.8 WS1: plan coverage reads the session's tasks, so honor --store here too.
  const { pipeline } = loadSession({ storeRoot: flags['store'] });
  const tasks = pipeline.context.tasks;
  if (tasks.length === 0) {
    process.stderr.write(`${new NoPlanError().message}\n`);
    process.exit(1);
  }
  // --store is optional (design WS4; v1.2 WS3): the default is the discovered
  // project root — the old join(cwd, '.superwagui', 'specs') default produced
  // the double-specs bug and is retired.
  const storeRoot = flags['store'] ?? discoverProjectRoot();
  const store = openStoreOrExit(storeRoot);
  try {
    const report = new PlanCoverage({ tasks, store }).coverage();
    const lines: string[] = [
      `spwg plan coverage — ${report.totals.planTasks} plan task(s), ${report.totals.specs} store spec(s)`,
      '',
      'unbound by status (in store, referenced by no plan task):',
    ];
    const groups = Object.entries(report.unboundByStatus);
    if (groups.length === 0) {
      lines.push('  (none)');
    } else {
      for (const [status, group] of groups) {
        lines.push(`  ${status} (${group.length}):`);
        for (const spec of group) lines.push(`    ${spec.id} — ${spec.title}`);
      }
    }
    lines.push('', 'orphaned (referenced by plan, absent from store):');
    if (report.orphaned.length === 0) {
      lines.push('  (none)');
    } else {
      for (const orphan of report.orphaned) {
        lines.push(`  ${orphan.id} — referenced by: ${orphan.referencedBy.join(', ')}`);
      }
    }
    lines.push(
      '',
      `totals: specs=${report.totals.specs}, planTasks=${report.totals.planTasks}, ` +
        `unbound=${report.totals.unbound}, orphaned=${report.totals.orphaned}`,
    );
    process.stdout.write(`${lines.join('\n')}\n`);
  } catch (error) {
    if (error instanceof NoPlanError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  } finally {
    store.close();
  }
}

function runScan(args: string[]): void {
  const { positionals, flags } = parseFlags(args, COMMAND_FLAGS.scan, 'scan');
  // v1.6 A3: <repo> stays a REQUIRED positional (committed behavior). The
  // positional-vs---store inconsistency is resolved by documenting it in
  // --help above rather than by changing the argument contract.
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
  // v1.1 WS1/T6: the shared SpecService owns the scan invocation and facts
  // path resolution; this command keeps parsing, warnings, and formatting.
  let result;
  try {
    result = new SpecService({}).scan({
      sourceRoot: repoRoot,
      ...(flags['out'] ? { outPath: flags['out'] } : {}),
    });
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
  assertStoreRoot(flags['store'], 'seed');
  const file = positionals[0];
  if (!file || positionals.length > 1) {
    process.stderr.write('seed requires exactly one <candidates.json> argument\n');
    process.exit(2);
  }
  // v1.2 WS3: --store is optional — the default is the discovered project root.
  const storeRoot = flags['store'] ?? discoverProjectRoot();
  // v1.2 WS3: citations are verified against the discovered project root by
  // default, so a seed run from a nested subdirectory still resolves sources
  // relative to the repo (the old cwd default only worked from the repo root).
  const repoRoot = flags['repo'] ?? discoverProjectRoot();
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
  assertStoreRoot(flags['store'], 'review');
  const action = positionals[0];
  if (!action || !['list', 'confirm', 'reject', 'rework', 'supersede'].includes(action)) {
    process.stderr.write(
      'review requires an action: "list", "confirm <id>", "reject <id>", "rework <id>", or "supersede <old-id> --from <new-spec.md>"\n',
    );
    process.exit(2);
  }
  if (positionals.length > 2) {
    process.stderr.write(`review ${action} takes at most one <id> argument\n`);
    process.exit(2);
  }
  // v1.2 WS3: --store is optional — the default is the discovered project root.
  const storeRoot = flags['store'] ?? discoverProjectRoot();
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
  // v1.1 WS1/T6: business calls go through the shared service; this command
  // keeps parsing, exit codes, and stdout formatting.
  const service = new SpecService({ store });
  // v1.1 WS2/T8: supersede creates a new spec from a markdown file and moves
  // the old spec to superseded. Every existence check runs before the first
  // write so a failing call never leaves half the work done.
  if (action === 'supersede') {
    const oldId = positionals[1];
    if (!oldId) {
      process.stderr.write('review supersede requires <old-id>\n');
      process.exit(2);
    }
    const fromPath = flags['from'];
    if (!fromPath) {
      process.stderr.write('review supersede requires --from <new-spec.md>\n');
      process.exit(2);
    }
    const by = (flags['by'] ?? '').trim();
    if (!by) {
      process.stderr.write('review requires --by <who>\n');
      process.exit(2);
    }
    const note = (flags['note'] ?? '').trim();
    // Function declaration (not a const arrow): TypeScript's never-call
    // control-flow analysis only kicks in for declarations / explicitly
    // annotated consts, which is what makes the try/catch below typecheck.
    function fail(message: string): never {
      process.stderr.write(`${message}\n`);
      process.exit(1);
    }
    if (!service.get(oldId)) {
      // Matches the confirm/reject/rework convention: unknown ids go to stdout.
      process.stdout.write(`unknown spec: ${oldId}\n`);
      process.exit(1);
    }
    let fileText: string;
    try {
      fileText = readFileSync(fromPath, 'utf8');
    } catch {
      fail(`supersede failed: cannot read ${fromPath}`);
    }
    let parsed: ReturnType<typeof markdownToSpec>;
    try {
      parsed = markdownToSpec(fileText);
    } catch (error) {
      fail(`supersede failed: invalid spec file: ${(error as Error).message}`);
    }
    // v1.6 B1: the shared SpecService.supersede owns every precondition (old id
    // exists, not self, target id free, old status may retire) and the writes,
    // so a rejected supersede never leaves an orphaned new spec or a dangling
    // edge behind. The surface keeps its output conventions: rejected → stdout,
    // other failures → stderr.
    try {
      service.supersede(oldId, parsed.node, parsed.body, { by, ...(note ? { note } : {}) });
    } catch (error) {
      if (error instanceof SpecStoreError && error.code === 'transition_rejected') {
        process.stdout.write(`supersede rejected: ${error.message}\n`);
        process.exit(1);
      }
      if (error instanceof SpecStoreError) fail(`supersede failed: ${error.message}`);
      throw error;
    }
    process.stdout.write(`superseded: ${oldId} → ${parsed.node.id} by=${by}\n`);
    return;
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
    const rows = service
      .nodes()
      .filter((n) => n.status === status)
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, limit);
    // v1.2 WS5 OBS-D: --json emits the rows as a JSON array (empty queue ->
    // []) and nothing else, so `spwg review list --json | jq .` always parses.
    // The default output stays the human-readable TSV. Presence-based flag,
    // matching the seed --force convention.
    if (flags['json'] !== undefined) {
      process.stdout.write(
        `${JSON.stringify(rows.map((n) => ({ id: n.id, status: n.status, title: n.title })), null, 2)}\n`,
      );
      return;
    }
    if (rows.length === 0) {
      process.stdout.write(`review queue empty (status=${status})\n`);
      return;
    }
    for (const n of rows) {
      process.stdout.write(`${n.id}\t${n.status}\t${n.title}\n`);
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
  // v1.1 WS2/T7: rework reverses a review decision (confirmed|unknown ->
  // under_review); legality lives in the core state machine, not here.
  const to =
    action === 'confirm'
      ? ('confirmed' as const)
      : action === 'reject'
        ? ('unknown' as const)
        : ('under_review' as const);
  try {
    service.transition(id, to, { by, ...(note ? { note } : {}) });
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
      : action === 'reject'
        ? `rejected: ${id} → unknown by=${by}\n`
        : `reworked: ${id} → under_review by=${by}\n`,
  );
}

const COVERAGE_KINDS = ['function', 'macro', 'class'] as const;

function runCoverage(args: string[]): void {
  const { flags } = parseFlags(args, COMMAND_FLAGS.coverage, 'coverage');
  assertStoreRoot(flags['store'], 'coverage');
  // v1.2 WS3: --store is optional — the default is the discovered project root.
  const storeRoot = flags['store'] ?? discoverProjectRoot();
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
    process.stderr.write(`coverage failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  // v1.1 WS1/T6: the shared service owns the facts sequence (WS0 migration
  // hint, B-3 stale auto-rescan). An explicit --facts keeps the pre-service
  // contract: a missing file is a loud failure, never a silent rescan.
  const service = new SpecService({ store });
  const factsRoot = flags['repo'] ?? store.sourceRoot;
  if (flags['facts'] && !existsSync(flags['facts'])) {
    process.stderr.write(`coverage failed: facts file not found: ${flags['facts']}\n`);
    process.exit(1);
  }
  let facts;
  try {
    const resolution = service.resolveFacts({
      sourceRoot: factsRoot,
      ...(flags['facts'] ? { factsPath: flags['facts'] } : {}),
      scanSuggestion: `\`spwg scan ${factsRoot}\``,
    });
    // v1.1 WS0: surface a migration hint when only the legacy facts file exists.
    if (resolution.migrationHint) process.stderr.write(`warning: ${resolution.migrationHint}\n`);
    if (resolution.facts === null) {
      process.stderr.write(
        `coverage failed: no facts at ${resolution.factsPath} — the source root does not look like a code repo\n`,
      );
      process.exit(1);
    }
    facts = resolution.facts;
  } catch (error) {
    process.stderr.write(`coverage failed: ${(error as Error).message}\n`);
    process.exit(1);
  }
  const report = computeCoverage(facts, service.nodes(), {
    ...(flags['module'] !== undefined ? { module: flags['module'] } : {}),
    ...(kind !== undefined ? { kind: kind as (typeof COVERAGE_KINDS)[number] } : {}),
  });
  // v1.8 WS4/T7-T8: actionable coverage — a directory-grouped ranked top-N
  // priority list (which modules to spec first) plus a bounded orphan list.
  // `--limit <n>` caps the ranked list (default 10); `--all` (or `--limit all`)
  // shows every ranked module and every orphan. Note: the flag parser treats a
  // bare `--all` as a value flag, so put `--all` last (or use `--limit N`).
  const limitArg = flags['limit'];
  const showAll = flags['all'] !== undefined || limitArg === 'all';
  let limit = 10;
  if (!showAll && limitArg !== undefined) {
    const parsed = Number.parseInt(limitArg, 10);
    if (!Number.isInteger(parsed) || parsed < 1) {
      process.stderr.write(
        `invalid --limit value: ${limitArg} (expected a positive integer or "all")\n`,
      );
      process.exit(2);
    }
    limit = parsed;
  }
  const ranking = showAll ? report.ranking : report.ranking.slice(0, limit);
  process.stdout.write(
    `coverage: covered ${report.covered} / denominator ${report.denominator} (${report.totalOrphans} orphan(s))\n`,
  );
  process.stdout.write(
    `ranking (directories by uncovered definitions${showAll ? ', all' : `, top ${limit}`}):\n`,
  );
  for (const dir of ranking) {
    const pct = Math.round(dir.coverage * 100);
    process.stdout.write(
      `  ${dir.dir}: ${dir.covered}/${dir.total} covered (${dir.uncovered} uncovered, ${pct}%)\n`,
    );
  }
  const orphans = showAll ? report.gaps : report.orphans;
  for (const gap of orphans) {
    process.stdout.write(
      `orphan: ${gap.path}:${gap.startLine}-${gap.endLine} ${gap.name} (${gap.kind})\n`,
    );
  }
  if (report.totalOrphans > orphans.length) {
    process.stdout.write(
      `... and ${report.totalOrphans - orphans.length} more orphan(s) — use --all to show every orphan\n`,
    );
  }
  if (report.warning) {
    process.stdout.write(`warning: ${report.warning}\n`);
  }
}

function runDossier(args: string[]): void {
  const { flags } = parseFlags(args, COMMAND_FLAGS.dossier, 'dossier');
  assertStoreRoot(flags['store'], 'dossier');
  const outDir = flags['out'];
  if (!outDir) {
    process.stderr.write('dossier requires --out <dir>\n');
    process.exit(2);
  }
  // v1.2 WS3: --store is optional — the default is the discovered project root.
  const storeRoot = flags['store'] ?? discoverProjectRoot();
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