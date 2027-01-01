// v1.8 WS1 + WS5: session commands honor `--store` as the project-root
// selector for the pipeline session (previously every session command resolved
// the session at discoverProjectRoot() and silently ignored --store), the
// write-intent commands warn loudly when they would create a fresh session at
// the wrong root, and session commands reject the store-only `--repo` flag.
//
// The CLI is exercised as a subprocess (`node --import tsx cli.ts …`) because it
// is a process-exit program; app-service/core resolve to source via their
// package exports, spec-core to its built dist (WS1 changes no spec-core code).
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');
const CLI = join(REPO_ROOT, 'packages', 'orchestration', 'src', 'cli.ts');

const tmpRoots: string[] = [];
const freshRoot = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'spwg-ws1-'));
  tmpRoots.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true });
});

interface CliResult {
  stdout: string;
  stderr: string;
  code: number;
}

// Spawn the CLI from the repo root so `tsx` and node_modules resolve, while
// every test passes an explicit --store so session state stays isolated from
// the repo's own dogfooding session.
function runCli(args: string[]): CliResult {
  const r = spawnSync(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return { stdout: r.stdout ?? '', stderr: r.stderr ?? '', code: r.status ?? -1 };
}

const sessionFile = (root: string) => join(root, '.superwagui', 'session.json');
const readSession = (root: string) =>
  JSON.parse(readFileSync(sessionFile(root), 'utf8')) as {
    state: string;
    ctx: Record<string, unknown>;
  };

describe('spwg session commands honor --store (v1.8 WS1)', () => {
  it('advance --store creates the session at the store root, not the discovered root', () => {
    const root = freshRoot();
    const r = runCli(['advance', 'CLARIFYING', '--store', root]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('advanced: IDLE → CLARIFYING');
    expect(existsSync(sessionFile(root))).toBe(true);
    expect(readSession(root).state).toBe('CLARIFYING');
  });

  it('status --store reads the session from the store root', () => {
    const root = freshRoot();
    runCli(['advance', 'CLARIFYING', '--store', root]);
    const r = runCli(['status', '--store', root]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).state).toBe('CLARIFYING');
  });

  it('doctor --store reports the session at the store root (T2)', () => {
    const root = freshRoot();
    runCli(['advance', 'CLARIFYING', '--store', root]);
    // Give the root a minimal store so doctor's store check passes and the exit
    // code reflects the session/gate checks under test, not a missing store.
    mkdirSync(join(root, '.superwagui', 'specs'), { recursive: true });
    const r = runCli(['doctor', '--store', root]);
    expect(r.code).toBe(0);
    // The session line must point at the --store root, not the discovered root.
    expect(r.stdout).toContain(`session: state=CLARIFYING`);
    expect(r.stdout).not.toContain('no session file at');
  });

  it('verify --store loads the session from the store root and persists the fold (T3)', () => {
    const root = freshRoot();
    runCli(['advance', 'CLARIFYING', '--store', root]);
    // A specs/ dir makes the store openable; citations/drift still fail (the
    // store is empty and the sourceRoot is not a code repo), so the exit
    // stays 1, but the tests gate passes with a trivial command and the fold
    // must still be persisted.
    mkdirSync(join(root, '.superwagui', 'specs'), { recursive: true });
    const r = runCli(['verify', '--store', root, '--test-cmd', 'true']);
    expect(r.code).toBe(1);
    const session = readSession(root);
    expect(session.ctx.testsPassed).toBe(true);
  });

  it('record review --store writes the session at the store root', () => {
    const root = freshRoot();
    runCli(['advance', 'CLARIFYING', '--store', root]);
    const r = runCli(['record', 'review', '--by', 'Nowng', '--store', root]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('review recorded');
    expect(readSession(root).ctx.reviewDone).toBe(true);
  });
});

describe('spwg write-intent commands warn loudly on a fresh session (v1.8 Q3)', () => {
  it('record design --store <fresh root> emits the LOUD warning and still writes', () => {
    const root = freshRoot();
    const r = runCli(['record', 'design', '--by', 'Nowng', '--store', root]);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain('WARNING');
    expect(r.stderr).toContain('WRITE pipeline state');
    expect(r.stdout).toContain('design recorded');
    expect(readSession(root).ctx.designApproved).toBe(true);
  });

  it('advance --store <fresh root> emits only the soft warning (read-style)', () => {
    const root = freshRoot();
    const r = runCli(['advance', 'CLARIFYING', '--store', root]);
    expect(r.stderr).toContain('warning:');
    expect(r.stderr).not.toContain('WRITE pipeline state');
  });

  it('status --store <fresh root> emits only the soft warning', () => {
    const root = freshRoot();
    const r = runCli(['status', '--store', root]);
    expect(r.stderr).toContain('warning:');
    expect(r.stderr).not.toContain('WRITE pipeline state');
  });
});

describe('spwg session commands reject the store-only --repo flag (v1.8 WS5)', () => {
  it('advance rejects --repo with exit 2 and the known-flag list', () => {
    const root = freshRoot();
    const r = runCli(['advance', 'CLARIFYING', '--repo', root]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('unknown flag --repo');
    expect(r.stderr).toContain('--store');
  });

  it('status rejects --repo but accepts --store', () => {
    const root = freshRoot();
    runCli(['advance', 'CLARIFYING', '--store', root]);
    const rejected = runCli(['status', '--repo', root]);
    expect(rejected.code).toBe(2);
    expect(rejected.stderr).toContain('unknown flag --repo');
    const accepted = runCli(['status', '--store', root]);
    expect(accepted.code).toBe(0);
  });
});

// cli.store-root.fail-fast: an explicit --store that is not a project root
// while an ancestor IS one means the caller pointed at a subdirectory (e.g.
// .superwagui/specs). Fail fast with exit 2 and a hint naming the ancestor
// root BEFORE any session load, store write, or gate run — previously the
// command happily created a nested junk session under the subdirectory.
// Discovered default roots are never rejected, and a path with no marker
// ancestor passes through to the command's own store error.
describe('spwg fails fast on an explicit --store that is not a project root (cli.store-root.fail-fast)', () => {
  it('advance --store <root>/.superwagui/specs exits 2 with an ancestor hint and writes no session', () => {
    const root = freshRoot();
    const specs = join(root, '.superwagui', 'specs');
    mkdirSync(specs, { recursive: true });
    const r = runCli(['advance', 'CLARIFYING', '--store', specs]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`--store ${root}`); // the hint must name the ancestor project root
    // No nested junk session under specs/, and nothing written at the real root.
    expect(existsSync(join(specs, '.superwagui', 'session.json'))).toBe(false);
    expect(existsSync(sessionFile(root))).toBe(false);
  });

  it('a path deeper than specs/ and a trailing-slash form get the same hint', () => {
    const root = freshRoot();
    const deep = join(root, '.superwagui', 'specs', 'requirements');
    mkdirSync(deep, { recursive: true });
    const r = runCli(['status', '--store', `${deep}/`]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`--store ${root}`);
    expect(existsSync(join(deep, '.superwagui'))).toBe(false);
  });

  it('a path with no marker ancestor passes through to the command\'s own error, not the hint', () => {
    const root = freshRoot(); // no .superwagui anywhere up the tree
    const r = runCli(['repair', '--store', root]);
    expect(r.code).toBe(1); // the store's own error (openStoreOrExit), not fail-fast
    expect(r.stderr).toContain('store open failed');
    expect(r.stderr).not.toContain('is not a project root');
  });
});

// cli.verify.no-session-on-store-failure: verify must never create or modify
// a session file when the spec store could not be opened — the fold
// (recordVerification + save) belongs to a successful store load only. The
// stdout JSON report stays the source of truth for the run itself.
describe('spwg verify records no session fold when the store cannot be opened (cli.verify.no-session-on-store-failure)', () => {
  it('a store-open failure creates no session file and says the fold was not recorded', () => {
    const root = freshRoot(); // empty, no marker ancestor anywhere → fail-fast passes through
    const r = runCli(['verify', '--store', root, '--test-cmd', 'true']);
    expect(r.code).toBe(1); // citations/drift gates fail: store open failed
    const report = JSON.parse(r.stdout);
    expect(report.ok).toBe(false);
    const tests = report.checks.find((c: { id: string; passed: boolean }) => c.id === 'tests');
    expect(tests.passed).toBe(true); // the tests gate itself ran fine
    expect(r.stderr).toContain('were not recorded');
    expect(existsSync(join(root, '.superwagui', 'session.json'))).toBe(false); // no session created
  });

  it('an existing session is left byte-identical when the store cannot be opened', () => {
    const root = freshRoot();
    runCli(['advance', 'CLARIFYING', '--store', root]); // session exists; no specs → store open fails
    const before = readFileSync(sessionFile(root), 'utf8');
    const r = runCli(['verify', '--store', root, '--test-cmd', 'true']);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('were not recorded');
    expect(readFileSync(sessionFile(root), 'utf8')).toBe(before); // untouched
  });
});