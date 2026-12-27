import { describe, it, expect } from 'vitest';
import {
  runVerification,
  applyVerification,
  type VerificationDeps,
} from '@superwagui/orchestration';
import type { OverrideRecord } from '@superwagui/core';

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

// v1.2 WS4 OBS-A: verify is purely diagnostic — it reads the session's
// overrides to ANNOTATE failing gates, never consumes or mutates them.
describe('runVerification override annotations (v1.2 WS4 OBS-A)', () => {
  function ov(gate: string, by = 'alice', reason = 'accepted risk'): OverrideRecord {
    return { gate: gate as OverrideRecord['gate'], by, reason, at: '2026-12-27T00:00:00.000Z' };
  }

  it('failing gate with a valid override → annotation on the check + summary counts it', () => {
    const report = runVerification(
      deps({ verifyCitations: () => ({ passed: false, detail: 'passRate 0/1' }) }),
      [ov('citations_ok')],
    );
    const c = report.checks.find((x) => x.id === 'citations')!;
    expect(c.annotation).toBe('(override active: by=alice reason=accepted risk)');
    expect(report.overrideSummary).toBe('1 override(s) active');
  });

  it('failing gate without overrides → no annotation, no summary', () => {
    const report = runVerification(deps({ verifyCitations: () => ({ passed: false }) }));
    const c = report.checks.find((x) => x.id === 'citations')!;
    expect(c.annotation).toBeUndefined();
    expect(report.overrideSummary).toBeUndefined();
  });

  it('passing gate with an override → no annotation (annotations mark FAIL lines only)', () => {
    const report = runVerification(deps(), [ov('citations_ok')]);
    const c = report.checks.find((x) => x.id === 'citations')!;
    expect(c.passed).toBe(true);
    expect(c.annotation).toBeUndefined();
    expect(report.overrideSummary).toBeUndefined();
  });

  it('incomplete override record (empty reason) does not annotate or count', () => {
    const report = runVerification(
      deps({ verifyCitations: () => ({ passed: false }) }),
      [ov('citations_ok', 'alice', '   ')],
    );
    expect(report.checks.find((x) => x.id === 'citations')!.annotation).toBeUndefined();
    expect(report.overrideSummary).toBeUndefined();
  });

  it('latest matching override wins the annotation; summary counts matching records', () => {
    const report = runVerification(
      deps({ checkDrift: () => ({ passed: false }) }),
      [ov('no_blocking_drift', 'alice', 'first pass'), ov('no_blocking_drift', 'bob', 'second pass')],
    );
    const d = report.checks.find((x) => x.id === 'drift')!;
    expect(d.annotation).toBe('(override active: by=bob reason=second pass)');
    expect(report.overrideSummary).toBe('2 override(s) active');
  });

  it('override for an unrelated gate neither annotates nor counts', () => {
    const report = runVerification(
      deps({ verifyCitations: () => ({ passed: false }) }),
      [ov('no_blocking_drift')],
    );
    expect(report.checks.find((x) => x.id === 'citations')!.annotation).toBeUndefined();
    expect(report.overrideSummary).toBeUndefined();
  });
});

// v1.2 WS4 OBS-B: failing-gate suggestions must name the CLI repair paths,
// not only the MCP tool (both surfaces stay documented).
describe('runVerification CLI-path suggestions (v1.2 WS4 OBS-B)', () => {
  it('failing citations suggestions include the CLI rework/supersede path and keep the MCP mentions', () => {
    const report = runVerification(deps({ verifyCitations: () => ({ passed: false }) }));
    const text = report.checks.find((x) => x.id === 'citations')!.suggestions.join(' ');
    expect(text).toContain('spwg review rework');
    expect(text).toContain('spwg review supersede');
    expect(text).toContain('--from <new-spec.md>');
    expect(text).toContain('swg_spec_upsert');
  });

  it('failing drift suggestions include the CLI rework/supersede path and keep the MCP mentions', () => {
    const report = runVerification(deps({ checkDrift: () => ({ passed: false }) }));
    const text = report.checks.find((x) => x.id === 'drift')!.suggestions.join(' ');
    expect(text).toContain('spwg review rework');
    expect(text).toContain('spwg review supersede');
    expect(text).toContain('swg_spec_upsert');
  });
});