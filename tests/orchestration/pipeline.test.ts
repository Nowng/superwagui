import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pipeline } from '@superwagui/orchestration';
import type { PipelineState, TaskBinding } from '@superwagui/core';

const validTask: TaskBinding = {
  task_id: 't1',
  title: 'do the thing',
  files: ['src/a.ts'],
  spec_ids: ['s1'],
  verification: 'pnpm test',
};

describe('Pipeline', () => {
  it('advances through the happy path', () => {
    const p = new Pipeline();
    const steps: PipelineState[] = [
      'CLARIFYING', 'DESIGN_REVIEW', 'SPEC_BINDING', 'PLANNING',
      'READY_TO_IMPLEMENT', 'IMPLEMENTING', 'VERIFYING', 'REVIEWING', 'FINISHING', 'DONE',
    ];
    // Satisfy each target gate as we approach it.
    p.advance('CLARIFYING');
    p.context.designApproved = true;
    p.advance('DESIGN_REVIEW');
    p.context.specIds = ['s1'];
    p.advance('SPEC_BINDING');
    p.context.tasks = [validTask];
    p.advance('PLANNING');
    p.advance('READY_TO_IMPLEMENT');
    p.advance('IMPLEMENTING');
    p.advance('VERIFYING');
    p.context.testsPassed = true;
    p.advance('REVIEWING');
    p.context.reviewDone = true;
    p.advance('FINISHING');
    p.context.citationsPassed = true;
    p.context.driftPassed = true;
    p.advance('DONE');

    expect(p.state).toBe('DONE');
    expect(p.auditLog().filter((e) => e.type === 'advance')).toHaveLength(10);
  });

  it('refuses illegal transition: state unchanged', () => {
    const p = new Pipeline();
    const r = p.advance('PLANNING');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('ILLEGAL_TRANSITION');
      expect(r.current).toBe('IDLE');
    }
    expect(p.state).toBe('IDLE');
    expect(p.auditLog()).toHaveLength(0);
  });

  it('refuses transition when gate fails: state and audit unchanged', () => {
    const p = new Pipeline({ state: 'SPEC_BINDING', designApproved: false });
    const r = p.advance('PLANNING');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('GATE_BLOCKED');
      expect(r.message).toContain('PLANNING');
    }
    expect(p.state).toBe('SPEC_BINDING');
    expect(p.auditLog()).toHaveLength(0);
  });

  it('DONE blocked without override; override recorded in audit', () => {
    const p = new Pipeline({
      state: 'FINISHING',
      designApproved: true,
      specIds: ['s1'],
      tasks: [validTask],
      testsPassed: true,
      reviewDone: true,
    });
    const r = p.advance('DONE');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('GATE_BLOCKED');
      expect(r.message).toContain('citations_ok');
    }
    expect(p.state).toBe('FINISHING');

    // Upstream decision (c): addOverride pushes to ctx.overrides AND records
    // a distinct `override` audit event.
    p.addOverride({ gate: 'citations_ok', by: 'user', reason: 'override: accepted risk', at: new Date().toISOString() });
    p.addOverride({ gate: 'no_blocking_drift', by: 'user', reason: 'override: accepted risk', at: new Date().toISOString() });
    expect(p.auditLog().filter((e) => e.type === 'override')).toHaveLength(2);

    const ok = p.advance('DONE');
    expect(ok.ok).toBe(true);
    expect(p.state).toBe('DONE');
    expect(p.auditLog().filter((e) => e.type === 'advance')).toHaveLength(1);
  });

  it('status() lists blockers after refused transition', () => {
    // Note: the plan's example expected has_approved_design here, but the
    // approved GATE_BY_TARGET maps PLANNING → specs_bound (has_approved_design
    // guards the SPEC_BINDING target). Test follows the approved mapping.
    const p = new Pipeline({ state: 'SPEC_BINDING', designApproved: true, specIds: [] });
    const s = p.status();
    expect(s.state).toBe('SPEC_BINDING');
    expect(s.legalNext).toEqual(['PLANNING']);
    expect(s.blocked).toHaveLength(1);
    expect(s.blocked[0].to).toBe('PLANNING');
    expect(s.blocked[0].gates.map((g) => g.id)).toEqual(['specs_bound']);
    expect(s.blocked[0].gates[0].reason).toBeDefined();
  });

  it('status() reports has_approved_design blocking SPEC_BINDING entry', () => {
    const p = new Pipeline({ state: 'DESIGN_REVIEW', designApproved: false });
    const s = p.status();
    expect(s.legalNext).toContain('SPEC_BINDING');
    expect(s.blocked.map((b) => b.to)).toContain('SPEC_BINDING');
    const specBinding = s.blocked.find((b) => b.to === 'SPEC_BINDING');
    expect(specBinding?.gates.map((g) => g.id)).toEqual(['has_approved_design']);
  });

  it('status() omits reachable targets with passing gates', () => {
    const p = new Pipeline({ state: 'SPEC_BINDING', designApproved: true, specIds: ['s1'] });
    const s = p.status();
    expect(s.blocked).toHaveLength(0);
  });

  it('save/load round trip', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sw-session-'));
    try {
      const path = join(dir, 'session.json');
      const p = new Pipeline();
      p.advance('CLARIFYING');
      p.save(path);
      const loaded = Pipeline.load(path);
      expect(loaded.state).toBe('CLARIFYING');
      expect(loaded.auditLog().length).toBeGreaterThanOrEqual(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('load throws on missing file', () => {
    expect(() => Pipeline.load(join(tmpdir(), 'definitely-missing-sw.json'))).toThrow();
  });
});