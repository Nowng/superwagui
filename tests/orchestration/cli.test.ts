import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pipeline } from '@superwagui/orchestration';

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

describe('sw-status CLI', () => {
  it('reports IDLE with no session file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sw-cli-'));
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
    const dir = mkdtempSync(join(tmpdir(), 'sw-cli-'));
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
    const dir = mkdtempSync(join(tmpdir(), 'sw-cli-'));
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
    const dir = mkdtempSync(join(tmpdir(), 'sw-cli-'));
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