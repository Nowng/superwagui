import { describe, it, expect } from 'vitest';
import {
  runVerification,
  applyVerification,
  type VerificationDeps,
} from '@superwagui/orchestration';

function deps(overrides: Partial<VerificationDeps> = {}): VerificationDeps {
  return {
    runTests: () => ({ passed: true }),
    verifyCitations: () => ({ passed: true }),
    checkDrift: () => ({ passed: true }),
    ...overrides,
  };
}

describe('runVerification', () => {
  it('all checks passing → ok, no suggestions', () => {
    const report = runVerification(deps());
    expect(report.ok).toBe(true);
    expect(report.checks.map((c) => c.id)).toEqual(['tests', 'citations', 'drift']);
    for (const c of report.checks) {
      expect(c.passed).toBe(true);
      expect(c.suggestions).toEqual([]);
    }
  });

  it('failing tests → not ok with actionable suggestions', () => {
    const report = runVerification(
      deps({ runTests: () => ({ passed: false, detail: '2 of 10 tests failed' }) }),
    );
    expect(report.ok).toBe(false);
    const tests = report.checks.find((c) => c.id === 'tests')!;
    expect(tests.passed).toBe(false);
    expect(tests.detail).toBe('2 of 10 tests failed');
    expect(tests.suggestions.length).toBeGreaterThan(0);
    expect(tests.suggestions.join(' ')).toContain('pnpm test');
    // M1 fix: tests_pass is not overridable — no override suggestion here.
    expect(tests.suggestions.join(' ')).toContain('not overridable');
    expect(tests.suggestions.join(' ')).not.toContain('spwg override');
    // Passing checks stay suggestion-free.
    expect(report.checks.find((c) => c.id === 'citations')!.suggestions).toEqual([]);
  });

  it('failing citations → suggestions name the failing ids and the repair path', () => {
    const report = runVerification(
      deps({
        verifyCitations: () => ({
          passed: false,
          detail: 'passRate 1/2',
          failingIds: ['req.auth.session-timeout'],
        }),
      }),
    );
    expect(report.ok).toBe(false);
    const c = report.checks.find((c) => c.id === 'citations')!;
    const text = c.suggestions.join(' ');
    expect(text).toContain('swg_verify_citations');
    expect(text).toContain('swg_spec_upsert');
    expect(text).toContain('req.auth.session-timeout');
    expect(text).toContain('spwg override citations_ok');
  });

  it('failing drift → suggestions explain kinds and repair path', () => {
    const report = runVerification(
      deps({
        checkDrift: () => ({ passed: false, detail: '1 drift item', driftKinds: ['changed'] }),
      }),
    );
    expect(report.ok).toBe(false);
    const d = report.checks.find((c) => c.id === 'drift')!;
    const text = d.suggestions.join(' ');
    expect(text).toContain('swg_check_drift');
    expect(text).toContain('changed');
    expect(text).toContain('spwg override no_blocking_drift');
  });

  it('all three failing → ok=false and every check carries suggestions', () => {
    const report = runVerification(
      deps({
        runTests: () => ({ passed: false }),
        verifyCitations: () => ({ passed: false }),
        checkDrift: () => ({ passed: false }),
      }),
    );
    expect(report.ok).toBe(false);
    for (const c of report.checks) {
      expect(c.passed).toBe(false);
      expect(c.suggestions.length).toBeGreaterThan(0);
    }
  });
});

describe('applyVerification', () => {
  it('maps check results onto pipeline context flags', () => {
    const report = runVerification(
      deps({ verifyCitations: () => ({ passed: false }) }),
    );
    expect(applyVerification(report)).toEqual({
      testsPassed: true,
      citationsPassed: false,
      driftPassed: true,
    });
  });
});