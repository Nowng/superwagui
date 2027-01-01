import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pipeline } from '@superwagui/orchestration';
import { SpecStore, computeDigest, scanRepo, type SpecNode } from '@superwagui/spec-core';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');
const cliPath = join(repoRoot, 'packages/orchestration/src/cli.ts');
const tsxBin = join(repoRoot, 'node_modules/.bin/tsx');

function runStatus(cwd: string): { stdout: string; status: number } {
  try {
    const stdout = execFileSync(tsxBin, [cliPath, 'status'], { cwd, encoding: 'utf8' });
    return { stdout, status: 0 };
  } catch (e) {
    const err = e as { stdout?: string; status?: number };
    return { stdout: err.stdout ?? '', status: err.status ?? 1 };
  }
}

describe('spwg-status CLI', () => {
  it('reports IDLE with no session file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runStatus(dir);
      expect(status).toBe(0);
      const report = JSON.parse(stdout);
      expect(report.state).toBe('IDLE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports saved session state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const p = new Pipeline();
      p.advance('CLARIFYING');
      p.save(join(dir, '.superwagui', 'session.json'));
      const { stdout } = runStatus(dir);
      const report = JSON.parse(stdout);
      expect(report.state).toBe('CLARIFYING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('shows blocker reasons from a saved SPEC_BINDING session', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const p = new Pipeline({ state: 'SPEC_BINDING', designApproved: true, specIds: [] });
      p.save(join(dir, '.superwagui', 'session.json'));
      const { stdout } = runStatus(dir);
      const report = JSON.parse(stdout);
      expect(report.blocked).toHaveLength(1);
      expect(report.blocked[0].gates.map((g: { id: string }) => g.id)).toEqual(['specs_bound']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 with stderr message on unknown subcommand', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const err = (() => {
        try {
          execFileSync(tsxBin, [cliPath, 'bogus'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
          return null;
        } catch (e) {
          return e as { status?: number; stderr?: string };
        }
      })();
      expect(err).not.toBeNull();
      expect(err!.status).toBe(2);
      expect(err!.stderr).toContain('bogus');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function runCli(args: string[], cwd: string): { stdout: string; status: number } {
  try {
    const stdout = execFileSync(tsxBin, [cliPath, ...args], { cwd, encoding: 'utf8' });
    return { stdout, status: 0 };
  } catch (e) {
    const err = e as { stdout?: string; status?: number };
    return { stdout: err.stdout ?? '', status: err.status ?? 1 };
  }
}

function writeJson(dir: string, name: string, value: unknown): string {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(value));
  return file;
}

function runCliFull(args: string[], cwd: string): { stdout: string; stderr: string; status: number } {
  // spawnSync (not execFileSync) so stderr is captured on BOTH paths —
  // execFileSync discards it when the child exits 0.
  const r = spawnSync(tsxBin, [cliPath, ...args], { cwd, encoding: 'utf8' });
  return { stdout: r.stdout ?? '', stderr: r.stderr ?? '', status: r.status ?? 1 };
}

// dir = CLI cwd (session lives here); storeRoot = the code repo that also hosts specs/.
function makeWorkspace(): { dir: string; storeRoot: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-verify-'));
  const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-store-'));
  return {
    dir,
    storeRoot,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(storeRoot, { recursive: true, force: true });
    },
  };
}

function demoNode(path: string, startLine: number, endLine: number, digest: string): SpecNode {
  return {
    id: 'req.demo',
    type: 'requirement',
    ears: null,
    status: 'generated',
    nature: 'technical',
    origin: 'explicit',
    confidence: 0.5,
    title: 'Demo requirement',
    sources: [{ path, startLine, endLine, digest, certainty: 'static' }],
    edges: [],
    review: [],
  };
}

type ParsedCheck = { id: string; passed: boolean; detail?: string; suggestions: string[]; annotation?: string };

function checksById(report: { checks: ParsedCheck[] }): Record<string, ParsedCheck> {
  return Object.fromEntries(report.checks.map((c) => [c.id, c]));
}

// Scan a throwaway copy of storeRoot to learn the exact range/digest a real
// extraction would record for the `add` function, so specs can cite it truthfully.
function probeAddFact(storeRoot: string, probeOut: string): { startLine: number; endLine: number; digest: string } {
  scanRepo({ repoRoot: storeRoot, outPath: probeOut });
  const facts = JSON.parse(readFileSync(probeOut, 'utf8')).facts as {
    kind: string; name: string; startLine: number; endLine: number; digest: string;
  }[];
  const fn = facts.find((f) => f.kind === 'function' && f.name === 'add');
  if (!fn) throw new Error('probe scan found no `add` function fact');
  return { startLine: fn.startLine, endLine: fn.endLine, digest: fn.digest };
}

describe('validate-specs CLI', () => {
  it('exits 0 for a valid draft batch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = writeJson(dir, 'drafts.json', [{ id: 'auth.login', title: 't' }]);
      const { status } = runCli(['validate-specs', file], dir);
      expect(status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 and prints invalid spec id for a bad id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = writeJson(dir, 'drafts.json', [{ id: 'Auth.Login', title: 't' }]);
      const { stdout, status } = runCli(['validate-specs', file], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('invalid spec id');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 for a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { status } = runCli(['validate-specs', join(dir, 'nope.json')], dir);
      expect(status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 for invalid JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = join(dir, 'bad.json');
      writeFileSync(file, '{not json');
      const { stdout, status } = runCli(['validate-specs', file], dir);
      expect(status).toBe(2);
      expect(stdout).toContain('invalid JSON');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('validate-plan CLI', () => {
  it('exits 0 for a plan where every task binds specs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = writeJson(dir, 'plan.json', [
        { task_id: 't1', title: 'a', files: ['x.ts'], spec_ids: ['s1'], verification: 'pnpm test' },
      ]);
      const { status } = runCli(['validate-plan', file], dir);
      expect(status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 and prints has no spec ids for an unbound task', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = writeJson(dir, 'plan.json', [
        { task_id: 't1', title: 'a', files: ['x.ts'], spec_ids: [], verification: 'pnpm test' },
      ]);
      const { stdout, status } = runCli(['validate-plan', file], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('has no spec ids');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 with a validation error for a malformed task (M3), not a crash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      // docs/specs/03 lists "task without spec_ids" as a case the validator
      // must reject with an error — not a TypeError stack trace.
      const file = writeJson(dir, 'plan.json', [
        { task_id: 't1', title: 'x', files: [], verification: [] },
      ]);
      const { stdout, status } = runCli(['validate-plan', file], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('malformed');
      expect(stdout).not.toContain('TypeError');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 when the plan file is not a JSON array (N1, matches record plan)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = writeJson(dir, 'plan.json', { tasks: [] });
      const { stdout, status } = runCli(['validate-plan', file], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('JSON array');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('verify CLI', () => {
  it('runs tests but fails citations and drift without a store root', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const { stdout, stderr, status } = runCliFull(['verify', '--test-cmd', 'true'], dir);
      expect(status).toBe(1);
      const report = JSON.parse(stdout);
      expect(report.ok).toBe(false);
      const byId = checksById(report);
      expect(byId.tests.passed).toBe(true);
      expect(byId.citations.passed).toBe(false);
      expect(byId.citations.detail).toContain('no spec store found');
      expect(byId.drift.passed).toBe(false);
      expect(byId.drift.detail).toContain('no spec store found');
      // The report must tell a human exactly which override to record.
      expect(byId.citations.suggestions.join(' ')).toContain('spwg override citations_ok');
      expect(byId.drift.suggestions.join(' ')).toContain('spwg override no_blocking_drift');
      // cli.verify.no-session-on-store-failure: with no openable store the
      // fold is NOT recorded — no session file is created, stderr says so,
      // and the stdout JSON report is the source of truth.
      expect(stderr).toContain('were not recorded');
      expect(existsSync(join(dir, '.superwagui', 'session.json'))).toBe(false);
    } finally {
      cleanup();
    }
  });

  // v1.2 WS4 OBS-A acceptance: after recording an override, `spwg verify`
  // annotates the failing gate's line — and stays purely diagnostic (the
  // override survives the verify run; consumption stays at `advance`).
  it('OBS-A: an active override annotates the failing citations line and survives verify', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const rec = runCli(['override', 'citations_ok', '--by', 'alice', '--reason', 'accepted risk'], dir);
      expect(rec.status).toBe(0);
      const { stdout, status } = runCli(['verify', '--test-cmd', 'true'], dir);
      expect(status).toBe(1); // citations fail: no store in the workspace
      const report = JSON.parse(stdout);
      const byId = checksById(report);
      expect(byId.citations.passed).toBe(false);
      expect(byId.citations.annotation).toBe('(override active: by=alice reason=accepted risk)');
      expect(report.overrideSummary).toBe('1 override(s) active');
      // OBS-B: the failing citations suggestions carry the CLI rework path.
      expect(byId.citations.suggestions.join(' ')).toContain('review rework');
      // Purely diagnostic: verify must not consume the override.
      const session = JSON.parse(readFileSync(join(dir, '.superwagui', 'session.json'), 'utf8'));
      expect(session.ctx.overrides).toHaveLength(1);
      expect(session.ctx.overrides[0].by).toBe('alice');
    } finally {
      cleanup();
    }
  });

  it('OBS-A: without overrides, no annotation and no summary appear', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const { stdout } = runCli(['verify', '--test-cmd', 'true'], dir);
      const report = JSON.parse(stdout);
      const byId = checksById(report);
      expect(byId.citations.annotation).toBeUndefined();
      expect(report.overrideSummary).toBeUndefined();
    } finally {
      cleanup();
    }
  });

  it('reports a failing test command and says tests_pass is not overridable', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const { stdout, status } = runCli(['verify', '--test-cmd', 'exit 1'], dir);
      expect(status).toBe(1);
      const byId = checksById(JSON.parse(stdout));
      expect(byId.tests.passed).toBe(false);
      expect(byId.tests.detail).toContain('exit 1');
      // M1 fix: tests_pass is not overridable — the suggestion must not
      // point at `spwg override tests_pass` (a silent no-op).
      expect(byId.tests.suggestions.join(' ')).toContain('not overridable');
      expect(byId.tests.suggestions.join(' ')).not.toContain('spwg override tests_pass');
    } finally {
      cleanup();
    }
  });

  it('exits 2 on positional arguments', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const { stderr, status } = runCliFull(['verify', 'extra'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('positional');
    } finally {
      cleanup();
    }
  });

  it('passes all three checks against a green store built from a real scan', () => {
    const { dir, storeRoot, cleanup } = makeWorkspace();
    try {
      writeFileSync(join(storeRoot, 'add.c'), 'int add(int a, int b) {\n  return a + b;\n}\n');
      const fact = probeAddFact(storeRoot, join(dir, 'probe-facts.json'));
      const store = SpecStore.open(storeRoot, { create: true });
      store.upsert(demoNode('add.c', fact.startLine, fact.endLine, fact.digest));
      store.close();
      const { stdout, status } = runCli(['verify', '--store', storeRoot, '--test-cmd', 'true'], dir);
      expect(status).toBe(0);
      const report = JSON.parse(stdout);
      expect(report.ok).toBe(true);
      const byId = checksById(report);
      expect(byId.tests.passed).toBe(true);
      expect(byId.citations.passed).toBe(true);
      expect(byId.drift.passed).toBe(true);
      // v1.8 WS1: `--store <root>` redirects the session to <root>/.superwagui/session.json,
      // so the verification fold is persisted at the store root (not the cwd).
      const session = JSON.parse(readFileSync(join(storeRoot, '.superwagui', 'session.json'), 'utf8'));
      expect(session.ctx.citationsPassed).toBe(true);
      expect(session.ctx.driftPassed).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('detects real drift when cited code changes after the spec was mined', () => {
    const { dir, storeRoot, cleanup } = makeWorkspace();
    try {
      writeFileSync(join(storeRoot, 'add.c'), 'int add(int a, int b) {\n  return a + b;\n}\n');
      const fact = probeAddFact(storeRoot, join(dir, 'probe-facts.json'));
      const store = SpecStore.open(storeRoot, { create: true });
      store.upsert(demoNode('add.c', fact.startLine, fact.endLine, fact.digest));
      store.close();
      // A real code change after mining: same range, different content.
      writeFileSync(join(storeRoot, 'add.c'), 'int add(int a, int b) {\n  return a - b;\n}\n');
      const { stdout, status } = runCli(['verify', '--store', storeRoot, '--test-cmd', 'true'], dir);
      expect(status).toBe(1);
      const report = JSON.parse(stdout);
      expect(report.ok).toBe(false);
      const byId = checksById(report);
      expect(byId.drift.passed).toBe(false);
      expect(byId.drift.detail).toContain('1 finding(s)');
      // Citations fail too: the recorded digest no longer matches the file.
      expect(byId.citations.passed).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('resolves citations and drift against --repo when store and code are separated (F4)', () => {
    const { dir, storeRoot, cleanup } = makeWorkspace();
    try {
      const repoRoot = join(dir, 'code-repo');
      mkdirSync(repoRoot, { recursive: true });
      writeFileSync(join(repoRoot, 'add.c'), 'int add(int a, int b) {\n  return a + b;\n}\n');
      const fact = probeAddFact(repoRoot, join(dir, 'probe-facts.json'));
      const store = SpecStore.open(storeRoot, { create: true, sourceRoot: repoRoot });
      store.upsert(demoNode('add.c', fact.startLine, fact.endLine, fact.digest));
      store.close();
      const { stdout, status } = runCli(
        ['verify', '--store', storeRoot, '--repo', repoRoot, '--test-cmd', 'true'],
        dir,
      );
      expect(status).toBe(0);
      const report = JSON.parse(stdout);
      expect(report.ok).toBe(true);
      const byId = checksById(report);
      expect(byId.citations.passed).toBe(true);
      expect(byId.drift.passed).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('resolves drift facts from the code root default, not the store dir (W-9)', () => {
    const { dir, storeRoot, cleanup } = makeWorkspace();
    try {
      const repoRoot = join(dir, 'code-repo');
      mkdirSync(repoRoot, { recursive: true });
      writeFileSync(join(repoRoot, 'add.c'), 'int add(int a, int b) {\n  return a + b;\n}\n');
      const fact = probeAddFact(repoRoot, join(dir, 'probe-facts.json'));
      const store = SpecStore.open(storeRoot, { create: true, sourceRoot: repoRoot });
      store.upsert(demoNode('add.c', fact.startLine, fact.endLine, fact.digest));
      store.close();
      // Scan at the DEFAULT location inside the code root (W-8 default).
      scanRepo({ repoRoot });
      const { stdout, status } = runCli(
        ['verify', '--store', storeRoot, '--repo', repoRoot, '--test-cmd', 'true'],
        dir,
      );
      expect(status).toBe(0);
      const byId = checksById(JSON.parse(stdout));
      expect(byId.drift.passed).toBe(true);
      // The facts were read from the code root default — the store dir was
      // never touched (the old bug looked in <store>/facts/facts.json).
      expect(existsSync(join(repoRoot, '.superwagui', 'facts.json'))).toBe(true);
      expect(existsSync(join(storeRoot, 'facts'))).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('honours an explicit --facts for the drift gate (W-9)', () => {
    const { dir, storeRoot, cleanup } = makeWorkspace();
    try {
      writeFileSync(join(storeRoot, 'add.c'), 'int add(int a, int b) {\n  return a + b;\n}\n');
      const original = probeAddFact(storeRoot, join(dir, 'probe-facts.json'));
      // Edit in place, then re-probe so the spec cites the CURRENT digest.
      writeFileSync(join(storeRoot, 'add.c'), 'int add(int a, int b) {\n  return a - b;\n}\n');
      const edited = probeAddFact(storeRoot, join(dir, 'probe-facts2.json'));
      const store = SpecStore.open(storeRoot, { create: true });
      store.upsert(demoNode('add.c', edited.startLine, edited.endLine, edited.digest));
      store.close();
      // Custom facts captured from the ORIGINAL content, written AFTER the
      // edit so the staleness gate considers them fresh and does not rescan.
      const customFacts = join(dir, 'custom-facts.json');
      writeFileSync(customFacts, JSON.stringify({
        generatedAt: new Date().toISOString(),
        fileCount: 1,
        facts: [{
          id: 'fact:add:1', kind: 'function', name: 'add', file: 'add.c',
          startLine: original.startLine, endLine: original.endLine, digest: original.digest,
        }],
      }));
      const { stdout, status } = runCli(
        ['verify', '--store', storeRoot, '--facts', customFacts, '--test-cmd', 'true'],
        dir,
      );
      const byId = checksById(JSON.parse(stdout));
      // Drift compared the spec against the CUSTOM facts (stale digest) and
      // flagged the mismatch — proof the explicit --facts was honoured instead
      // of a fresh rescan. Citations still pass: the spec matches the file.
      expect(byId.drift.passed).toBe(false);
      expect(byId.citations.passed).toBe(true);
      expect(status).toBe(1);
    } finally {
      cleanup();
    }
  });
});

describe('unknown flag rejection (W-10)', () => {
  it('exits 2 listing known flags when verify gets an unknown --flag', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const { stderr, status } = runCliFull(['verify', '--store', 'x', '--bogus', '1'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('unknown flag');
      expect(stderr).toContain('--bogus');
      // The known-flag list must include this subcommand's flags.
      expect(stderr).toContain('--test-cmd');
    } finally {
      cleanup();
    }
  });

  it('exits 2 for unknown flags on scan and doctor too', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const scan = runCliFull(['scan', dir, '--nope'], dir);
      expect(scan.status).toBe(2);
      expect(scan.stderr).toContain('--nope');
      const doctor = runCliFull(['doctor', '--wat'], dir);
      expect(doctor.status).toBe(2);
      expect(doctor.stderr).toContain('--wat');
    } finally {
      cleanup();
    }
  });

  it('accepts the --key=value form for known flags', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      // --facts=x is a KNOWN flag in = form: must not be rejected as unknown.
      // The store is missing, so verify fails loudly on the store gate — but
      // never with "unknown flag".
      const { stderr, status } = runCliFull(['verify', '--store=nope', '--facts=x.json'], dir);
      expect(stderr).not.toContain('unknown flag');
      expect(status).not.toBe(2);
    } finally {
      cleanup();
    }
  });
});

describe('override CLI', () => {
  it('records a valid override into the session', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const { stdout, status } = runCliFull(
        ['override', 'citations_ok', '--by', 'alice', '--reason', 'accepted risk, legacy citation'],
        dir,
      );
      expect(status).toBe(0);
      expect(stdout).toContain('override recorded');
      const session = JSON.parse(readFileSync(join(dir, '.superwagui', 'session.json'), 'utf8'));
      expect(session.ctx.overrides).toHaveLength(1);
      const rec = session.ctx.overrides[0];
      expect(rec.gate).toBe('citations_ok');
      expect(rec.by).toBe('alice');
      expect(rec.reason).toContain('accepted risk');
      expect(Number.isNaN(Date.parse(rec.at))).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('rejects unknown gates, non-overridable gates, missing by/reason, and extra positionals with exit 2', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const bad: [string[], string][] = [
        [['override', 'bogus_gate', '--by', 'a', '--reason', 'b'], 'unknown or missing gate'],
        [['override', '--by', 'a', '--reason', 'b'], 'unknown or missing gate'],
        // m5 regression: prototype-chain names must not pass the gate check.
        [['override', 'constructor', '--by', 'a', '--reason', 'b'], 'unknown or missing gate'],
        [['override', 'toString', '--by', 'a', '--reason', 'b'], 'unknown or missing gate'],
        // M1 fix: tests_pass records an override nowhere — reject it.
        [['override', 'tests_pass', '--by', 'a', '--reason', 'b'], 'not overridable'],
        [['override', 'has_approved_design', '--by', 'a', '--reason', 'b'], 'not overridable'],
        [['override', 'citations_ok', '--by', 'alice'], 'requires --by'],
        [['override', 'citations_ok', '--reason', 'why'], 'requires --by'],
        [['override', 'citations_ok', '--by', '  ', '--reason', 'why'], 'requires --by'],
        [['override', 'citations_ok', 'extra', '--by', 'a', '--reason', 'b'], 'exactly one'],
      ];
      for (const [args, msg] of bad) {
        const { stderr, status } = runCliFull(args, dir);
        expect(status).toBe(2);
        expect(stderr).toContain(msg);
      }
    } finally {
      cleanup();
    }
  });

  it('unblocks the DONE gates in status once valid overrides are recorded', () => {
    const { dir, cleanup } = makeWorkspace();
    try {
      const p = new Pipeline({ state: 'FINISHING', citationsPassed: false, driftPassed: false });
      p.save(join(dir, '.superwagui', 'session.json'));
      let report = JSON.parse(runStatus(dir).stdout);
      expect(report.blocked).toHaveLength(1);
      expect(report.blocked[0].to).toBe('DONE');
      expect(report.blocked[0].gates.map((g: { id: string }) => g.id).sort()).toEqual([
        'citations_ok',
        'no_blocking_drift',
      ]);
      runCliFull(['override', 'citations_ok', '--by', 'alice', '--reason', 'accepted risk'], dir);
      runCliFull(['override', 'no_blocking_drift', '--by', 'bob', '--reason', 'accepted risk'], dir);
      report = JSON.parse(runStatus(dir).stdout);
      expect(report.blocked).toHaveLength(0);
    } finally {
      cleanup();
    }
  });
});
describe('advance CLI', () => {
  it('advances IDLE → CLARIFYING on a fresh workspace and persists the state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['advance', 'CLARIFYING'], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('advanced: IDLE → CLARIFYING');
      expect(stdout).toContain('legalNext');
      const report = JSON.parse(runStatus(dir).stdout);
      expect(report.state).toBe('CLARIFYING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects an illegal jump IDLE → PLANNING with exit 1 and legalNext', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['advance', 'PLANNING'], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('illegal transition');
      expect(stdout).toContain('current state: IDLE');
      expect(stdout).toContain('legalNext');
      // state must not have moved
      const report = JSON.parse(runStatus(dir).stdout);
      expect(report.state).toBe('IDLE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports GATE_BLOCKED with exit 1 when FINISHING → DONE gates fail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const p = new Pipeline({ state: 'FINISHING', citationsPassed: false, driftPassed: false });
      p.save(join(dir, '.superwagui', 'session.json'));
      const { stdout, status } = runCli(['advance', 'DONE'], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('gate blocked');
      expect(stdout).toContain('citations_ok');
      expect(stdout).toContain('no_blocking_drift');
      // state must not have moved
      const report = JSON.parse(runStatus(dir).stdout);
      expect(report.state).toBe('FINISHING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 on an unknown target state, listing legal states', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['advance', 'BOGUS'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('unknown state: BOGUS');
      expect(stderr).toContain('CLARIFYING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 when the <STATE> argument is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['advance'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('advance takes exactly one <STATE>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('record CLI', () => {
  function seedSession(dir: string, ctx: Record<string, unknown>): void {
    const p = new Pipeline(ctx as never);
    p.save(join(dir, '.superwagui', 'session.json'));
  }

  it('records design approval, persists it, and unblocks the SPEC_BINDING gate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['record', 'design', '--by', 'alice'], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('design recorded: approved by=alice');
      const session = JSON.parse(readFileSync(join(dir, '.superwagui', 'session.json'), 'utf8'));
      expect(session.ctx.designApproved).toBe(true);
      expect(runCli(['advance', 'CLARIFYING'], dir).status).toBe(0);
      expect(runCli(['advance', 'DESIGN_REVIEW'], dir).status).toBe(0);
      const adv = runCli(['advance', 'SPEC_BINDING'], dir);
      expect(adv.status).toBe(0);
      expect(adv.stdout).toContain('advanced: DESIGN_REVIEW → SPEC_BINDING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 when record design is missing --by', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['record', 'design'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('--by');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('binds specs, persists them, and unblocks the PLANNING gate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      seedSession(dir, { state: 'SPEC_BINDING', designApproved: true });
      const { stdout, status } = runCli(['record', 'specs', '--ids', 'req.a,req.b'], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('specs recorded: 2 bound');
      const session = JSON.parse(readFileSync(join(dir, '.superwagui', 'session.json'), 'utf8'));
      expect(session.ctx.specIds).toEqual(['req.a', 'req.b']);
      const adv = runCli(['advance', 'PLANNING'], dir);
      expect(adv.status).toBe(0);
      expect(adv.stdout).toContain('advanced: SPEC_BINDING → PLANNING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates spec ids against the store when --store is given', () => {
    const { dir, storeRoot, cleanup } = makeWorkspace();
    try {
      const store = SpecStore.open(storeRoot, { create: true });
      store.upsert(demoNode('add.c', 1, 3, 'digest'));
      store.close();
      seedSession(dir, { state: 'SPEC_BINDING', designApproved: true });
      const ok = runCli(['record', 'specs', '--ids', 'req.demo', '--store', storeRoot], dir);
      expect(ok.status).toBe(0);
      const bad = runCli(['record', 'specs', '--ids', 'req.demo,req.ghost', '--store', storeRoot], dir);
      expect(bad.status).toBe(1);
      expect(bad.stdout).toContain('req.ghost');
    } finally {
      cleanup();
    }
  });

  it('exits 2 when record specs is missing --ids', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['record', 'specs'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('--ids');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('record specs --store with a bad store gives a clean error, not a stack trace (m6)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const res = runCliFull(
        ['record', 'specs', '--ids', 'req.a', '--store', join(dir, 'no-such-store')],
        dir,
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('store open failed');
      expect(res.stderr).not.toContain('SpecStoreError');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('record specs without --store warns that ids are unvalidated (m7)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const res = runCliFull(['record', 'specs', '--ids', 'req.a'], dir);
      expect(res.status).toBe(0);
      expect(res.stderr).toContain('NOT validated');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records a valid plan and unblocks the READY_TO_IMPLEMENT gate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      seedSession(dir, { state: 'PLANNING', designApproved: true, specIds: ['req.demo'] });
      const file = writeJson(dir, 'plan.json', [
        { task_id: 't1', title: 'Implement add', files: ['src/add.c'], spec_ids: ['req.demo'], verification: 'pnpm test' },
      ]);
      const { stdout, status } = runCli(['record', 'plan', '--file', file], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('plan recorded: 1 task');
      const adv = runCli(['advance', 'READY_TO_IMPLEMENT'], dir);
      expect(adv.status).toBe(0);
      expect(adv.stdout).toContain('advanced: PLANNING → READY_TO_IMPLEMENT');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 when the plan references an unknown spec id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      seedSession(dir, { state: 'PLANNING', specIds: ['req.demo'] });
      const file = writeJson(dir, 'plan.json', [
        { task_id: 't1', title: 'x', files: ['a.c'], spec_ids: ['req.ghost'], verification: 'pnpm test' },
      ]);
      const { stdout, status } = runCli(['record', 'plan', '--file', file], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('references unknown spec req.ghost');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 when the plan file is not a JSON array', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = writeJson(dir, 'plan.json', { tasks: [] });
      const { stdout, status } = runCli(['record', 'plan', '--file', file], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('JSON array');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('record plan without --store warns that spec ids are unvalidated (m7)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      seedSession(dir, { state: 'PLANNING', specIds: ['req.demo'] });
      const file = writeJson(dir, 'plan.json', [
        { task_id: 't1', title: 'x', files: ['a.c'], spec_ids: ['req.demo'], verification: 'pnpm test' },
      ]);
      const res = runCliFull(['record', 'plan', '--file', file], dir);
      expect(res.status).toBe(0);
      expect(res.stderr).toContain('NOT validated');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 when record plan is missing --file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['record', 'plan'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('--file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records review done and unblocks the FINISHING gate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      seedSession(dir, { state: 'REVIEWING', testsPassed: true });
      const { stdout, status } = runCli(['record', 'review', '--by', 'alice'], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('review recorded: done by=alice');
      const adv = runCli(['advance', 'FINISHING'], dir);
      expect(adv.status).toBe(0);
      expect(adv.stdout).toContain('advanced: REVIEWING → FINISHING');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 when record review is missing --by', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['record', 'review'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('--by');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 on unknown target or extra positional arguments', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const unknown = runCliFull(['record', 'bogus'], dir);
      expect(unknown.status).toBe(2);
      expect(unknown.stderr).toContain('unknown or missing record target');
      const extra = runCliFull(['record', 'design', 'extra', '--by', 'alice'], dir);
      expect(extra.status).toBe(2);
      expect(extra.stderr).toContain('exactly one <what>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── Phase 6: reverse path (scan + seed) ────────────────────────────────────

function makeCodeRepo(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-repo-'));
  writeFileSync(
    join(dir, 'calc.js'),
    [
      'export function add(a, b) {',
      '  return a + b;',
      '}',
      '',
      'export function sub(a, b) {',
      '  return a - b;',
      '}',
    ].join('\n'),
  );
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function scanFactsFor(repo: string, name: string): { startLine: number; endLine: number; digest: string } {
  const out = join(repo, '.superwagui', 'facts.json');
  scanRepo({ repoRoot: repo, outPath: out });
  const facts = JSON.parse(readFileSync(out, 'utf8')).facts as {
    kind: string; name: string; startLine: number; endLine: number; digest: string;
  }[];
  const fn = facts.find((f) => f.kind === 'function' && f.name === name);
  if (!fn) throw new Error(`scan found no \`${name}\` function fact`);
  return { startLine: fn.startLine, endLine: fn.endLine, digest: fn.digest };
}

describe('scan CLI', () => {
  it('scans a code repo and writes facts.json', () => {
    const { dir, cleanup } = makeCodeRepo();
    try {
      const { stdout, status } = runCli(['scan', dir], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toMatch(/scan: 1 file\(s\), \d+ fact\(s\)/);
      expect(stdout).toContain(`facts written: ${join(dir, '.superwagui', 'facts.json')}`);
      expect(existsSync(join(dir, '.superwagui', 'facts.json'))).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('warns on a non-code root but still exits 0', () => {
    const empty = mkdtempSync(join(tmpdir(), 'spwg-cli-empty-'));
    try {
      // (runCliFull also captures stderr now; kept as spawnSync for parity.)
      const res = spawnSync(tsxBin, [cliPath, 'scan', empty], { cwd: process.cwd(), encoding: 'utf8' });
      expect(res.status).toBe(0);
      expect(res.stderr).toContain('does not look like a code root');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('exits 2 without a repo argument', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['scan'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('<repo>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 for a missing repo directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stderr, status } = runCliFull(['scan', join(dir, 'nope')], dir);
      expect(status).toBe(1);
      expect(stderr).toContain('scan failed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('seed CLI', () => {
  it('seeds a verified candidate as under_review into the store', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-seed-'));
    try {
      const add = scanFactsFor(repo, 'add');
      const candidates = [
        {
          id: 'req.calc.add',
          type: 'requirement',
          ears: 'event',
          statement: 'WHEN add is called WITH two numbers THE SYSTEM SHALL return their sum.',
          sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
        },
      ];
      const file = writeJson(repo, 'candidates.json', candidates);
      const { stdout, status } = runCli(['seed', file, '--store', storeRoot, '--repo', repo], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('seeded req.calc.add: under_review');
      expect(stdout).toContain('1/1 citation-verified');
      const store = SpecStore.open(storeRoot);
      const seeded = store.list().find((f) => f.node.id === 'req.calc.add');
      expect(seeded).toBeDefined();
      expect(seeded!.node.status).toBe('under_review');
      expect(seeded!.node.ears).toBe('event');
      expect(seeded!.node.title).toContain('WHEN add is called');
      expect(seeded!.body).toContain('WHEN add is called');
    } finally {
      cleanup();
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('puts a candidate with a broken citation into the unknown pool', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-seed-'));
    try {
      const add = scanFactsFor(repo, 'add');
      const candidates = [
        {
          id: 'req.calc.bad',
          type: 'requirement',
          ears: 'event',
          statement: 'THE SYSTEM SHALL do something untrue.',
          sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: 'deadbeef' }],
        },
      ];
      const file = writeJson(repo, 'candidates.json', candidates);
      const { stdout, status } = runCli(['seed', file, '--store', storeRoot, '--repo', repo], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('seeded req.calc.bad: unknown');
      expect(stdout).toContain('(unverified citation)');
      const store = SpecStore.open(storeRoot);
      const node = store.list().find((f) => f.node.id === 'req.calc.bad')!.node;
      expect(node.status).toBe('unknown');
    } finally {
      cleanup();
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('exits 1 for invalid candidates', () => {
    const { dir, cleanup } = makeCodeRepo();
    try {
      const file = writeJson(dir, 'bad.json', [{ id: 'x' }]);
      const { stdout, status } = runCli(['seed', file, '--store', dir, '--repo', dir], process.cwd());
      expect(status).toBe(1);
      expect(stdout).toContain('invalid candidates');
    } finally {
      cleanup();
    }
  });

  it('seeds into the discovered project root when --store is omitted (WS3)', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    try {
      // First seed: bare code repo — discovery falls back to startDir and
      // creates <repo>/.superwagui/specs.
      const add = scanFactsFor(repo, 'add');
      const first = [
        {
          id: 'req.calc.add',
          type: 'requirement',
          ears: 'event',
          statement: 'WHEN add is called WITH two numbers THE SYSTEM SHALL return their sum.',
          sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
        },
      ];
      const file1 = writeJson(repo, 'candidates.json', first);
      expect(runCli(['seed', file1], repo).status).toBe(0);
      // Second seed from a nested subdir with NO flags: walk-up must find
      // the same project root and land in the same store.
      const nested = join(repo, 'src', 'deep');
      mkdirSync(nested, { recursive: true });
      const sub = scanFactsFor(repo, 'sub');
      const second = [
        {
          id: 'req.calc.sub',
          type: 'requirement',
          ears: 'event',
          statement: 'WHEN sub is called WITH two numbers THE SYSTEM SHALL return their difference.',
          sources: [{ path: 'calc.js', startLine: sub.startLine, endLine: sub.endLine, digest: sub.digest }],
        },
      ];
      const file2 = writeJson(repo, 'candidates.json', second);
      const { stdout, status } = runCli(['seed', file2], nested);
      expect(status).toBe(0);
      expect(stdout).toContain('seeded req.calc.sub: under_review');
      expect(existsSync(join(repo, '.superwagui', 'specs', 'requirements', 'req.calc.add.md'))).toBe(true);
      expect(existsSync(join(repo, '.superwagui', 'specs', 'requirements', 'req.calc.sub.md'))).toBe(true);
    } finally {
      cleanup();
    }
  });

  // ── M2 regressions: seed robustness ──

  it('rejects candidate ids SpecNodeSchema would refuse, before writing anything', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-seed-'));
    try {
      const add = scanFactsFor(repo, 'add');
      const candidates = [
        {
          id: 'My Spec!!',
          type: 'requirement',
          ears: 'event',
          statement: 'THE SYSTEM SHALL reject this id.',
          sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
        },
      ];
      const file = writeJson(repo, 'candidates.json', candidates);
      const { stdout, status } = runCli(['seed', file, '--store', storeRoot, '--repo', repo], process.cwd());
      expect(status).toBe(1);
      expect(stdout).toContain('invalid candidate id: "My Spec!!"');
      // WS3: id validation happens before the store is touched at all.
      expect(existsSync(join(storeRoot, '.superwagui'))).toBe(false);
    } finally {
      cleanup();
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('never silently reverts a confirmed spec on re-seed', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-seed-'));
    try {
      const add = scanFactsFor(repo, 'add');
      const good = {
        id: 'req.calc.add',
        type: 'requirement',
        ears: 'event',
        statement: 'WHEN add is called WITH two numbers THE SYSTEM SHALL return their sum.',
        sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
      };
      const file = writeJson(repo, 'candidates.json', [good]);
      expect(runCli(['seed', file, '--store', storeRoot, '--repo', repo], process.cwd()).status).toBe(0);
      const store = SpecStore.open(storeRoot, { sourceRoot: repo });
      store.transition('req.calc.add', 'confirmed', { by: 'alice', note: 'approved' });
      store.close();
      // Re-seed with a now-broken citation: the demotion to unknown must not
      // happen silently (confirmed -> unknown is also an illegal transition).
      const broken = { ...good, sources: [{ ...good.sources[0], digest: 'deadbeef' }] };
      const file2 = writeJson(repo, 'candidates2.json', [broken]);
      const { stdout, status } = runCli(['seed', file2, '--store', storeRoot, '--repo', repo], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('skipped req.calc.add: confirmed');
      expect(stdout).toContain('1 skipped (confirmed)');
      const after = SpecStore.open(storeRoot, { sourceRoot: repo });
      expect(after.list().find((f) => f.node.id === 'req.calc.add')!.node.status).toBe('confirmed');
      after.close();
      // With an explicit --force the re-seed proceeds but the illegal
      // confirmed -> unknown transition is reported, not crashed on.
      const { stdout: forced, status: forcedStatus } = runCliFull(
        ['seed', file2, '--store', storeRoot, '--repo', repo, '--force'],
        process.cwd(),
      );
      expect(forcedStatus).toBe(1);
      expect(forced).toContain('seed failed req.calc.add:');
      expect(forced).not.toContain('SpecStoreError');
    } finally {
      cleanup();
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('reports store open failures without a stack trace', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-seed-'));
    try {
      mkdirSync(join(storeRoot, '.superwagui'), { recursive: true });
      writeFileSync(join(storeRoot, '.superwagui', 'specs'), 'x'); // a file where the store dir is needed
      const add = scanFactsFor(repo, 'add');
      const candidates = [
        {
          id: 'req.calc.add',
          type: 'requirement',
          ears: 'event',
          statement: 'WHEN add is called THE SYSTEM SHALL return their sum.',
          sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
        },
      ];
      const file = writeJson(repo, 'candidates.json', candidates);
      const { stderr, status } = runCliFull(['seed', file, '--store', storeRoot, '--repo', repo], process.cwd());
      expect(status).toBe(1);
      expect(stderr).toContain('seed failed:');
      expect(stderr).not.toContain('    at '); // no stack trace
    } finally {
      cleanup();
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });
});

// ── Phase 6: review queue (list / confirm / reject) ────────────────────────

function seedDemoStore(): { repo: string; storeRoot: string; cleanup: () => void } {
  const { dir: repo, cleanup: cleanupRepo } = makeCodeRepo();
  const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-review-'));
  const cleanup = () => {
    cleanupRepo();
    rmSync(storeRoot, { recursive: true, force: true });
  };
  try {
    const add = scanFactsFor(repo, 'add');
    const candidates = [
      {
        id: 'req.calc.add',
        type: 'requirement',
        ears: 'event',
        statement: 'WHEN add is called WITH two numbers THE SYSTEM SHALL return their sum.',
        sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
      },
      {
        id: 'req.calc.bad',
        type: 'requirement',
        ears: 'event',
        statement: 'THE SYSTEM SHALL do something untrue.',
        sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: 'deadbeef' }],
      },
    ];
    const file = writeJson(repo, 'candidates.json', candidates);
    const { status } = runCli(['seed', file, '--store', storeRoot, '--repo', repo], process.cwd());
    if (status !== 0) throw new Error('seedDemoStore: seed failed');
    return { repo, storeRoot, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

describe('review CLI', () => {
  // v1.2 WS5 OBS-D: --json emits the rows as a parseable JSON array.
  it('review list --json emits a JSON array of rows (v1.2 WS5 OBS-D)', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(['review', 'list', '--store', storeRoot, '--json'], process.cwd());
      expect(status).toBe(0);
      const rows = JSON.parse(stdout);
      expect(Array.isArray(rows)).toBe(true);
      // seedDemoStore seeds one accepted spec; req.calc.bad is rejected at
      // seed time (bad digest) and never enters the queue.
      expect(rows).toEqual([
        { id: 'req.calc.add', status: 'under_review', title: expect.any(String) },
      ]);
    } finally {
      cleanup();
    }
  });

  it('review list --json emits [] for an empty queue (v1.2 WS5 OBS-D)', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(
        ['review', 'list', '--store', storeRoot, '--status', 'superseded', '--json'],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(JSON.parse(stdout)).toEqual([]);
    } finally {
      cleanup();
    }
  });

  it('lists under_review specs seeded from candidates', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(['review', 'list', '--store', storeRoot], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('req.calc.add');
      expect(stdout).toContain('1 spec(s) in review queue (status=under_review)');
      expect(stdout).not.toContain('req.calc.bad');
    } finally {
      cleanup();
    }
  });

  it('lists unknown-pool specs with --status unknown', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(['review', 'list', '--store', storeRoot, '--status', 'unknown'], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('req.calc.bad');
      expect(stdout).toContain('1 spec(s) in review queue (status=unknown)');
    } finally {
      cleanup();
    }
  });

  it('reports an empty queue', () => {
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-review-'));
    try {
      SpecStore.open(storeRoot, { create: true }).close();
      const { stdout, status } = runCli(['review', 'list', '--store', storeRoot], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('review queue empty');
    } finally {
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('exits 1 when the store directory does not exist', () => {
    const storeRoot = join(mkdtempSync(join(tmpdir(), 'spwg-cli-review-')), 'no-specs-here');
    try {
      const { stderr, status } = runCliFull(['review', 'list', '--store', storeRoot], process.cwd());
      expect(status).toBe(1);
      expect(stderr).toContain('not a store');
    } finally {
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('exits 2 for an invalid --status value', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stderr, status } = runCliFull(['review', 'list', '--store', storeRoot, '--status', 'bogus'], process.cwd());
      expect(status).toBe(2);
      expect(stderr).toContain('invalid --status');
    } finally {
      cleanup();
    }
  });

  it('confirms a verified spec when --repo resolves its citations', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(
        ['review', 'confirm', 'req.calc.add', '--store', storeRoot, '--repo', repo, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('confirmed: req.calc.add by=alice');
      const store = SpecStore.open(storeRoot);
      expect(store.list().find((f) => f.node.id === 'req.calc.add')!.node.status).toBe('confirmed');
    } finally {
      cleanup();
    }
  });

  it('confirms from an unrelated cwd via the persisted sourceRoot, no --repo (F5)', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    const otherCwd = mkdtempSync(join(tmpdir(), 'spwg-cli-cold-'));
    try {
      // seedDemoStore seeds with --repo repo → sourceRoot persisted (W-2).
      // Confirming from an unrelated cwd without --repo must still resolve
      // citations against the persisted sourceRoot — the original F5
      // cold-cache failure (bare open used to fall back to the store root).
      const { stdout, status } = runCli(
        ['review', 'confirm', 'req.calc.add', '--store', storeRoot, '--by', 'alice'],
        otherCwd,
      );
      expect(status).toBe(0);
      expect(stdout).toContain('confirmed: req.calc.add by=alice');
      const store = SpecStore.open(storeRoot);
      expect(store.list().find((f) => f.node.id === 'req.calc.add')!.node.status).toBe('confirmed');
    } finally {
      cleanup();
      rmSync(otherCwd, { recursive: true, force: true });
    }
  });

  it('rejects confirm when citations do not resolve against the store root', () => {
    const { dir: repo, cleanup: cleanupRepo } = makeCodeRepo();
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-review-'));
    try {
      const add = scanFactsFor(repo, 'add');
      const candidates = [
        {
          id: 'req.calc.add',
          type: 'requirement',
          ears: 'event',
          statement: 'WHEN add is called WITH two numbers THE SYSTEM SHALL return their sum.',
          sources: [{ path: 'calc.js', startLine: add.startLine, endLine: add.endLine, digest: add.digest }],
        },
      ];
      const file = writeJson(repo, 'candidates.json', candidates);
      // Seed WITHOUT --repo: seed persists repoRoot ?? cwd (W-2) — here the
      // test-runner cwd, where calc.js is missing, so the citation cannot
      // resolve and confirm must be rejected. (Stores seeded WITH --repo
      // keep resolving against the persisted repo; intended W-2 behavior.)
      const seeded = runCli(['seed', file, '--store', storeRoot], process.cwd());
      expect(seeded.status).toBe(0);
      const { stdout, status } = runCli(
        ['review', 'confirm', 'req.calc.add', '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('confirm rejected');
    } finally {
      cleanupRepo();
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('exits 1 for an unknown spec id', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(
        ['review', 'confirm', 'req.nope', '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('unknown spec: req.nope');
    } finally {
      cleanup();
    }
  });

  it('rejects a spec into the unknown pool with an auditable note', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCli(
        ['review', 'reject', 'req.calc.add', '--store', storeRoot, '--by', 'bob', '--note', 'not needed'],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('rejected: req.calc.add → unknown by=bob');
      const store = SpecStore.open(storeRoot);
      expect(store.list().find((f) => f.node.id === 'req.calc.add')!.node.status).toBe('unknown');
    } finally {
      cleanup();
    }
  });

  it('exits 2 when reject is missing --note or --by', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const noNote = runCliFull(['review', 'reject', 'req.calc.add', '--store', storeRoot, '--by', 'bob'], process.cwd());
      expect(noNote.status).toBe(2);
      expect(noNote.stderr).toContain('--note');
      const noBy = runCliFull(['review', 'reject', 'req.calc.add', '--store', storeRoot, '--note', 'x'], process.cwd());
      expect(noBy.status).toBe(2);
      expect(noBy.stderr).toContain('--by');
    } finally {
      cleanup();
    }
  });

  it('exits 2 without an action, exits 1 when the discovered root has no store', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const noAction = runCliFull(['review'], dir);
      expect(noAction.status).toBe(2);
      expect(noAction.stderr).toContain('review requires an action');
      // WS3: --store is optional — without it, discovery falls back to cwd,
      // which has no store here, so the run fails loudly (exit 1) instead of
      // a usage error (the old "requires --store" exit 2 is retired).
      const noStore = runCliFull(['review', 'list'], dir);
      expect(noStore.status).toBe(1);
      expect(noStore.stderr).toContain('not a store');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('coverage CLI', () => {
  it('reports covered functions and gaps for a seeded store', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    const factsPath = join(repo, '.superwagui', 'facts.json');
    try {
      scanRepo({ repoRoot: repo, outPath: factsPath });
      const { stdout, status } = runCli(
        ['coverage', '--store', storeRoot, '--facts', factsPath],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('coverage: covered 1 / denominator 2 (1 orphan(s))');
      expect(stdout).toContain('orphan: calc.js:5-7 sub (function)');
      expect(stdout).toContain('calc.js: 1/2 covered (1 uncovered, 50%)');
    } finally {
      cleanup();
    }
  });

  it('exits 1 when the facts file is missing', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stderr, status } = runCliFull(
        ['coverage', '--store', storeRoot, '--facts', join(storeRoot, 'nope.json')],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stderr).toContain('coverage failed');
    } finally {
      cleanup();
    }
  });

  it('exits 1 when the discovered root has no store, exits 2 on invalid --kind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      // WS3: --store is optional — discovery falls back to cwd, which has
      // no store here, so the run fails loudly (exit 1), not with a usage error.
      const noStore = runCliFull(['coverage', '--facts', 'x.json'], dir);
      expect(noStore.status).toBe(1);
      expect(noStore.stderr).toContain('coverage failed');
      const badKind = runCliFull(['coverage', '--store', dir, '--facts', 'x.json', '--kind', 'nope'], dir);
      expect(badKind.status).toBe(2);
      expect(badKind.stderr).toContain('invalid --kind');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves facts from the store sourceRoot when --facts is omitted (W-9/F5)', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      // seedDemoStore seeds with --repo repo → the store persists sourceRoot.
      scanRepo({ repoRoot: repo, outPath: join(repo, '.superwagui', 'facts.json') });
      // No --facts and no --repo: facts must resolve under the persisted
      // sourceRoot (repo), not the unrelated cwd.
      const { stdout, status } = runCli(['coverage', '--store', storeRoot], process.cwd());
      expect(status).toBe(0);
      expect(stdout).toContain('coverage: covered 1 / denominator 2 (1 orphan(s))');
      expect(stdout).toContain('calc.js: 1/2 covered (1 uncovered, 50%)');
    } finally {
      cleanup();
    }
  });

  it('honors --repo over the persisted sourceRoot for facts resolution', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    const other = mkdtempSync(join(tmpdir(), 'spwg-cli-cov-'));
    try {
      // v1.1 WS0: facts resolve ONLY at the current default under the
      // persisted sourceRoot — the legacy fallback is retired.
      scanRepo({ repoRoot: repo, outPath: join(repo, '.superwagui', 'facts.json') });
      const viaPersisted = runCli(['coverage', '--store', storeRoot], process.cwd());
      expect(viaPersisted.status).toBe(0);
      // --repo pointing at a repo without any facts file → loud failure.
      const viaOverride = runCliFull(['coverage', '--store', storeRoot, '--repo', other], process.cwd());
      expect(viaOverride.status).toBe(1);
      expect(viaOverride.stderr).toContain('coverage failed');
    } finally {
      cleanup();
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('accepts --limit/--all and prints the directory ranking (v1.8 WS4)', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    const factsPath = join(repo, '.superwagui', 'facts.json');
    try {
      scanRepo({ repoRoot: repo, outPath: factsPath });
      const limited = runCli(
        ['coverage', '--store', storeRoot, '--facts', factsPath, '--limit', '5'],
        process.cwd(),
      );
      expect(limited.status).toBe(0);
      expect(limited.stdout).toContain('ranking (directories by uncovered definitions, top 5):');
      expect(limited.stdout).toContain('calc.js: 1/2 covered (1 uncovered, 50%)');
      // --all (bare flag, must be last) shows every ranked module.
      const all = runCli(
        ['coverage', '--store', storeRoot, '--facts', factsPath, '--all'],
        process.cwd(),
      );
      expect(all.status).toBe(0);
      expect(all.stdout).toContain('ranking (directories by uncovered definitions, all):');
      expect(all.stdout).toContain('calc.js: 1/2 covered (1 uncovered, 50%)');
    } finally {
      cleanup();
    }
  });

  it('exits 2 on an invalid --limit value (v1.8 WS4)', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    const factsPath = join(repo, '.superwagui', 'facts.json');
    try {
      scanRepo({ repoRoot: repo, outPath: factsPath });
      const { stderr, status } = runCliFull(
        ['coverage', '--store', storeRoot, '--facts', factsPath, '--limit', '0'],
        process.cwd(),
      );
      expect(status).toBe(2);
      expect(stderr).toContain('invalid --limit value');
    } finally {
      cleanup();
    }
  });
});

describe('dossier CLI', () => {
  it('writes markdown and html outputs for a seeded store', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    const outDir = mkdtempSync(join(tmpdir(), 'spwg-cli-dossier-'));
    try {
      const { stdout, status } = runCli(
        ['dossier', '--store', storeRoot, '--out', outDir],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('dossier:');
      expect(existsSync(join(outDir, 'index.html'))).toBe(true);
      // v1.2 WS5 OBS-C: flat layout — markdown lands directly in outDir.
      expect(existsSync(join(outDir, 'index.md'))).toBe(true);
      expect(existsSync(join(outDir, 'modules'))).toBe(true);
      expect(existsSync(join(outDir, 'dossier'))).toBe(false);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      cleanup();
    }
  });

  it('exits 2 for an invalid --format and exits 2 without --out', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const badFormat = runCliFull(['dossier', '--store', storeRoot, '--out', '/tmp/x', '--format', 'pdf'], process.cwd());
      expect(badFormat.status).toBe(2);
      expect(badFormat.stderr).toContain('invalid --format');
      const noOut = runCliFull(['dossier', '--store', storeRoot], process.cwd());
      expect(noOut.status).toBe(2);
      expect(noOut.stderr).toContain('--out');
    } finally {
      cleanup();
    }
  });
});

describe('spwg help / suggestions CLI', () => {
  it('help lists all subcommands and exits 0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['help'], dir);
      expect(status).toBe(0);
      for (const cmd of ['status', 'validate-specs', 'validate-plan', 'verify', 'override', 'advance', 'record', 'plan', 'scan', 'seed', 'review', 'coverage', 'dossier', 'doctor', 'help']) {
        expect(stdout).toContain(cmd);
      }
      expect(stdout).toContain('usage: spwg');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('no arguments prints help and exits 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli([], dir);
      expect(status).toBe(2);
      expect(stdout).toContain('usage: spwg');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('suggests the closest subcommand for a near miss', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const near = runCliFull(['stat'], dir);
      expect(near.status).toBe(2);
      expect(near.stderr).toContain('did you mean "status"?');
      const far = runCliFull(['zzzzzzzz'], dir);
      expect(far.status).toBe(2);
      expect(far.stderr).not.toContain('did you mean');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('corrupt session file gives an actionable error from status', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      mkdirSync(join(dir, '.superwagui'), { recursive: true });
      writeFileSync(join(dir, '.superwagui', 'session.json'), '{not json');
      const res = runCliFull(['status'], dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('session file corrupt');
      expect(res.stderr).toContain('spwg doctor');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('status reports an unknown pipeline state as a corrupt session, not a crash (M4)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      mkdirSync(join(dir, '.superwagui'), { recursive: true });
      writeFileSync(
        join(dir, '.superwagui', 'session.json'),
        JSON.stringify({ state: 'FOO', ctx: {} }),
      );
      const res = runCliFull(['status'], dir);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('session file corrupt');
      expect(res.stderr).toContain('not a pipeline state');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('invalid JSON reports the parse error detail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const file = join(dir, 'broken.json');
      writeFileSync(file, '{oops');
      const { stdout } = runCli(['validate-specs', file], dir);
      expect(stdout).toContain('invalid JSON');
      expect(stdout).toContain(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('spwg doctor CLI', () => {
  it('warns on missing session and facts, exits 0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['doctor'], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('WARN session: no session file');
      expect(stdout).toContain('WARN facts:');
      expect(stdout).toContain('summary: 0 failure(s), 2 warning(s)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // v1.2 WS6 (OBS-E): legacy state detection — warn only, never auto-move.
  it('warns on legacy .wagui/ state and double-specs residue (v1.2 WS6)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      mkdirSync(join(dir, '.wagui'), { recursive: true });
      mkdirSync(join(dir, '.superwagui', 'specs', 'specs', 'requirements'), { recursive: true });
      const { stdout, status } = runCli(['doctor'], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('legacy wagui state found at .wagui/');
      expect(stdout).toContain('double-specs residue');
      expect(stdout).toContain('mv .superwagui/specs');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails on corrupt session file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      mkdirSync(join(dir, '.superwagui'), { recursive: true });
      writeFileSync(join(dir, '.superwagui', 'session.json'), '{not json');
      const { stdout, status } = runCli(['doctor'], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('FAIL session: corrupt');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports store counts and the unknown pool warning', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['doctor', '--store', storeRoot, '--repo', repo], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('store: 2 spec(s)');
      expect(stdout).toContain('under_review=1');
      expect(stdout).toContain('unknown=1');
      expect(stdout).toContain('unknown pool: 1');
    } finally {
      cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves facts against the store persisted sourceRoot, not cwd (F5/W-2)', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      scanRepo({ repoRoot: repo, outPath: join(repo, '.superwagui', 'facts.json') });
      // No --repo: doctor must check facts under the store's persisted
      // sourceRoot (repo), not the unrelated cwd.
      const { stdout, status } = runCli(['doctor', '--store', storeRoot], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('OK   facts:');
      expect(stdout).not.toContain('WARN facts:');
      expect(stdout).not.toContain('may be stale');
    } finally {
      cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('warns when source files are newer than facts', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      scanRepo({ repoRoot: repo, outPath: join(repo, '.superwagui', 'facts.json') });
      const fresh = runCli(['doctor', '--repo', repo], dir);
      expect(fresh.stdout).toContain('OK   facts:');
      expect(fresh.stdout).not.toContain('may be stale');
      writeFileSync(join(repo, 'later.js'), 'export const later = 1;\n');
      const stale = runCli(['doctor', '--repo', repo], dir);
      expect(stale.stdout).toContain('may be stale');
      expect(stale.status).toBe(0);
    } finally {
      cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prints a migration hint when only the legacy facts file exists (v1.1 WS0)', () => {
    const { dir: repo, cleanup } = makeCodeRepo();
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      mkdirSync(join(repo, 'facts'), { recursive: true });
      writeFileSync(join(repo, 'facts', 'facts.json'), '{"generatedAt":"2026-01-01T00:00:00.000Z","fileCount":0,"facts":[]}');
      const { stdout, status } = runCli(['doctor', '--repo', repo], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('WARN facts: legacy facts/facts.json found');
      expect(stdout).toContain('spwg scan');
      // the legacy file is recommended-for-migration, never read or moved
      expect(readFileSync(join(repo, 'facts', 'facts.json'), 'utf8')).toContain('2026-01-01');
      expect(existsSync(join(repo, '.superwagui', 'facts.json'))).toBe(false);
    } finally {
      cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when the store cannot be opened', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { stdout, status } = runCli(['doctor', '--store', join(dir, 'nope')], dir);
      expect(status).toBe(1);
      expect(stdout).toContain('FAIL store: cannot open');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects positional arguments', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const res = runCliFull(['doctor', 'extra'], dir);
      expect(res.status).toBe(2);
      expect(res.stderr).toContain('no positional arguments');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe('fastpath command removal (v1.1 WS0)', () => {
  it('rejects the removed fastpath subcommand as unknown', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const res = runCliFull(['fastpath', '--by', 'alice', '--reason', 'some durable reason here'], dir);
      expect(res.status).toBe(2);
      expect(res.stderr).toContain('unknown subcommand: fastpath');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── v1.1 WS2/T7: review rework (undo confirm/reject) ───────────────────────

function upsertRawSpec(storeRoot: string, id: string, status: SpecNode['status']): void {
  const store = SpecStore.open(storeRoot);
  store.upsert(
    {
      id,
      type: 'requirement',
      ears: 'event',
      status,
      nature: 'technical',
      origin: 'explicit',
      confidence: 0.9,
      title: `raw ${id}`,
      sources: [],
      edges: [],
      review: [],
    },
    { by: 'test-fixture' },
  );
  store.close();
}

describe('review rework (v1.1 WS2)', () => {
  it('reworks a confirmed spec back to under_review with an audit event', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      const confirmed = runCli(
        ['review', 'confirm', 'req.calc.add', '--store', storeRoot, '--repo', repo, '--by', 'alice'],
        process.cwd(),
      );
      expect(confirmed.status).toBe(0);
      const { stdout, status } = runCli(
        ['review', 'rework', 'req.calc.add', '--store', storeRoot, '--by', 'bob'],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('reworked: req.calc.add → under_review by=bob');
      const store = SpecStore.open(storeRoot);
      const node = store.list().find((f) => f.node.id === 'req.calc.add')!.node;
      expect(node.status).toBe('under_review');
      const evt = node.review[node.review.length - 1];
      expect(evt.action).toBe('transition');
      expect(evt.by).toBe('bob');
      store.close();
    } finally {
      cleanup();
    }
  });

  it('reworks a rejected spec (unknown pool) back to under_review', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      // seedDemoStore seeds req.calc.bad (unverified digest) into the unknown pool.
      const { stdout, status } = runCli(
        ['review', 'rework', 'req.calc.bad', '--store', storeRoot, '--by', 'bob'],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('reworked: req.calc.bad → under_review by=bob');
      const store = SpecStore.open(storeRoot);
      const node = store.list().find((f) => f.node.id === 'req.calc.bad')!.node;
      expect(node.status).toBe('under_review');
      store.close();
    } finally {
      cleanup();
    }
  });

  it('records --note on the rework audit event', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      runCli(
        ['review', 'confirm', 'req.calc.add', '--store', storeRoot, '--repo', repo, '--by', 'alice'],
        process.cwd(),
      );
      const { status } = runCli(
        ['review', 'rework', 'req.calc.add', '--store', storeRoot, '--by', 'bob', '--note', 'bulk confirm mistake'],
        process.cwd(),
      );
      expect(status).toBe(0);
      const store = SpecStore.open(storeRoot);
      const node = store.list().find((f) => f.node.id === 'req.calc.add')!.node;
      const evt = node.review[node.review.length - 1];
      expect(evt.note).toBe('bulk confirm mistake');
      store.close();
    } finally {
      cleanup();
    }
  });

  it('refuses rework on a superseded spec (terminal state)', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      upsertRawSpec(storeRoot, 'req.calc.gone', 'superseded');
      const { stdout, status } = runCliFull(
        ['review', 'rework', 'req.calc.gone', '--store', storeRoot, '--by', 'bob'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('rework rejected');
      expect(stdout).toContain('illegal_transition');
    } finally {
      cleanup();
    }
  });

  it('refuses rework on a deleted spec (terminal state)', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      upsertRawSpec(storeRoot, 'req.calc.wiped', 'deleted');
      const { stdout, status } = runCliFull(
        ['review', 'rework', 'req.calc.wiped', '--store', storeRoot, '--by', 'bob'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('rework rejected');
      expect(stdout).toContain('illegal_transition');
    } finally {
      cleanup();
    }
  });

  it('refuses rework on a spec already under_review (no self-loop)', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCliFull(
        ['review', 'rework', 'req.calc.add', '--store', storeRoot, '--by', 'bob'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('rework rejected');
      expect(stdout).toContain('illegal_transition');
    } finally {
      cleanup();
    }
  });

  it('exits 2 when rework is missing --by', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stderr, status } = runCliFull(
        ['review', 'rework', 'req.calc.add', '--store', storeRoot],
        process.cwd(),
      );
      expect(status).toBe(2);
      expect(stderr).toContain('review requires --by');
    } finally {
      cleanup();
    }
  });

  it('exits 1 for an unknown spec id', () => {
    const { storeRoot, cleanup } = seedDemoStore();
    try {
      const { stdout, status } = runCliFull(
        ['review', 'rework', 'req.nope', '--store', storeRoot, '--by', 'bob'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('unknown spec: req.nope');
    } finally {
      cleanup();
    }
  });
});

describe('review supersede (v1.1 WS2)', () => {
  function writeReplacement(dir: string, id: string, status = 'generated'): string {
    const file = join(dir, 'replacement.md');
    writeFileSync(
      file,
      [
        '---',
        `id: ${id}`,
        'type: requirement',
        'ears: event',
        `status: ${status}`,
        'nature: business',
        'origin: explicit',
        'confidence: 0.9',
        'title: The calculator shall sum two numbers',
        'sources: []',
        'edges: []',
        'review: []',
        '---',
        '',
        'WHEN sum is called WITH two numbers THE SYSTEM SHALL return their total.',
        '',
      ].join('\n'),
    );
    return file;
  }

  function confirmAdd(repo: string, storeRoot: string): void {
    const res = runCli(
      ['review', 'confirm', 'req.calc.add', '--store', storeRoot, '--repo', repo, '--by', 'alice'],
      process.cwd(),
    );
    if (res.status !== 0) throw new Error(`confirm failed: ${res.stdout}`);
  }

  it('supersedes a confirmed spec: new spec under_review, supersedes edge, old retired', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.add2');
      const { stdout, status } = runCli(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(0);
      expect(stdout).toContain('superseded: req.calc.add → req.calc.add2 by=alice');
      const store = SpecStore.open(storeRoot);
      const old = store.list().find((f) => f.node.id === 'req.calc.add')!.node;
      expect(old.status).toBe('superseded');
      expect(old.edges).toContainEqual({ type: 'supersedes', to: 'req.calc.add2' });
      const evt = old.review[old.review.length - 1];
      expect(evt.action).toBe('transition');
      expect(evt.by).toBe('alice');
      expect(evt.note).toBe('superseded by req.calc.add2');
      const neo = store.list().find((f) => f.node.id === 'req.calc.add2')!;
      expect(neo.node.status).toBe('under_review');
      expect(neo.body).toContain('WHEN sum is called');
      expect(neo.node.review.some((e) => e.action === 'create' && e.by === 'alice')).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('records an explicit --note on the supersede event', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.add2');
      const { status } = runCli(
        [
          'review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot,
          '--by', 'alice', '--note', 'replaces add with add-v2',
        ],
        process.cwd(),
      );
      expect(status).toBe(0);
      const store = SpecStore.open(storeRoot);
      const old = store.list().find((f) => f.node.id === 'req.calc.add')!.node;
      expect(old.review[old.review.length - 1].note).toBe('replaces add with add-v2');
    } finally {
      cleanup();
    }
  });

  it('forces the new spec to under_review even when the file says confirmed', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.add2', 'confirmed');
      const { status } = runCli(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(0);
      const store = SpecStore.open(storeRoot);
      const neo = store.list().find((f) => f.node.id === 'req.calc.add2')!.node;
      expect(neo.status).toBe('under_review');
    } finally {
      cleanup();
    }
  });

  it('rejects supersede of a spec that is not confirmed', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      // req.calc.add is still under_review (seed default) — only confirmed specs may be superseded.
      const file = writeReplacement(repo, 'req.calc.add2');
      const { stdout, status } = runCli(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('supersede rejected:');
      expect(stdout).toContain('illegal_transition');
    } finally {
      cleanup();
    }
  });

  it('leaves no orphaned spec or dangling edge when supersede is rejected (B1)', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      // req.calc.add is still under_review (seed default) — supersede must be
      // rejected. The point of B1: the rejection happens BEFORE any write, so
      // the replacement spec and the supersedes edge must NOT be persisted.
      const file = writeReplacement(repo, 'req.calc.add2');
      const { status } = runCli(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      const store = SpecStore.open(storeRoot);
      // The rejected replacement spec must not exist…
      expect(store.list().some((f) => f.node.id === 'req.calc.add2')).toBe(false);
      // …and the old spec must carry no dangling supersedes edge.
      const old = store.list().find((f) => f.node.id === 'req.calc.add')!.node;
      expect(old.edges.some((e) => e.type === 'supersedes')).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('rejects supersede of an already-superseded spec (terminal)', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.add2');
      runCli(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      const file2 = writeReplacement(repo, 'req.calc.add3');
      const { stdout, status } = runCli(
        ['review', 'supersede', 'req.calc.add', '--from', file2, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('supersede rejected:');
    } finally {
      cleanup();
    }
  });

  it('fails when --from is missing', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const { stderr, status } = runCliFull(
        ['review', 'supersede', 'req.calc.add', '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(2);
      expect(stderr).toContain('review supersede requires --from <new-spec.md>');
    } finally {
      cleanup();
    }
  });

  it('fails when the --from file does not exist', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const { stderr, status } = runCliFull(
        ['review', 'supersede', 'req.calc.add', '--from', join(repo, 'nope.md'), '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stderr).toContain('cannot read');
    } finally {
      cleanup();
    }
  });

  it('fails when the file has invalid frontmatter', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = join(repo, 'broken.md');
      writeFileSync(file, 'this is not a spec file\n');
      const { stderr, status } = runCliFull(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stderr).toContain('invalid spec file');
    } finally {
      cleanup();
    }
  });

  it('fails when the new spec would supersede itself', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.add');
      const { stderr, status } = runCliFull(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stderr).toContain('cannot supersede itself');
    } finally {
      cleanup();
    }
  });

  it('fails when the target spec id already exists', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.bad'); // exists in the unknown pool
      const { stderr, status } = runCliFull(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stderr).toContain('spec already exists: req.calc.bad');
    } finally {
      cleanup();
    }
  });

  it('fails on an unknown old spec id without creating the new spec', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      const file = writeReplacement(repo, 'req.calc.add2');
      const { stdout, status } = runCli(
        ['review', 'supersede', 'req.nope', '--from', file, '--store', storeRoot, '--by', 'alice'],
        process.cwd(),
      );
      expect(status).toBe(1);
      expect(stdout).toContain('unknown spec: req.nope');
      const store = SpecStore.open(storeRoot);
      expect(store.list().some((f) => f.node.id === 'req.calc.add2')).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('fails when --by is missing', () => {
    const { repo, storeRoot, cleanup } = seedDemoStore();
    try {
      confirmAdd(repo, storeRoot);
      const file = writeReplacement(repo, 'req.calc.add2');
      const { stderr, status } = runCliFull(
        ['review', 'supersede', 'req.calc.add', '--from', file, '--store', storeRoot],
        process.cwd(),
      );
      expect(status).toBe(2);
      expect(stderr).toContain('review requires --by <who>');
    } finally {
      cleanup();
    }
  });
});

describe('plan coverage CLI (v1-1.ws4)', () => {
  it('exits 1 with a loud message when no plan is recorded', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { status, stderr } = runCliFull(['plan', 'coverage'], dir);
      expect(status).toBe(1);
      expect(stderr).toContain('no plan recorded — run `spwg record plan` first');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports unbound and orphaned specs grouped by status', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    const storeRoot = mkdtempSync(join(tmpdir(), 'spwg-cli-store-'));
    try {
      const p = new Pipeline({
        state: 'IMPLEMENTING',
        tasks: [
          { task_id: 't1', title: 'T1', files: [], spec_ids: ['req.a', 'req.ghost'], verification: 'pnpm test' },
          { task_id: 't2', title: 'T2', files: [], spec_ids: [], verification: 'pnpm test' },
        ],
      });
      // v1.8 WS1: `plan coverage --store <root>` resolves the session under
      // <root>, so the session is saved at the store root (not a separate cwd).
      p.save(join(storeRoot, '.superwagui', 'session.json'));
      const node = (id: string, status: SpecNode['status']): SpecNode => ({
        id,
        type: 'requirement',
        ears: null,
        status,
        nature: 'technical',
        origin: 'explicit',
        confidence: 0.9,
        title: `the ${id} requirement`,
        sources: [],
        edges: [],
        review: [],
      });
      const store = SpecStore.open(storeRoot, { create: true });
      store.upsert(node('req.a', 'under_review'), { by: 'test' });
      store.upsert(node('req.b', 'generated'), { by: 'test' });
      store.close();
      const { stdout, status } = runCliFull(['plan', 'coverage', '--store', storeRoot], dir);
      expect(status).toBe(0);
      expect(stdout).toContain('generated (1)');
      expect(stdout).toContain('req.b');
      expect(stdout).not.toContain('req.a');
      expect(stdout).toContain('req.ghost');
      expect(stdout).toContain('referenced by: t1');
      expect(stdout).toContain('totals: specs=2, planTasks=2, unbound=1, orphaned=1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(storeRoot, { recursive: true, force: true });
    }
  });

  it('exits 2 on an unknown plan action', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { status, stderr } = runCliFull(['plan', 'bogus'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('plan requires an action');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 2 when plan is called without an action', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spwg-cli-'));
    try {
      const { status, stderr } = runCliFull(['plan'], dir);
      expect(status).toBe(2);
      expect(stderr).toContain('plan requires an action');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
