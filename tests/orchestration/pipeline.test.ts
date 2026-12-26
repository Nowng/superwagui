import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

  it('load rejects a session file whose state is not a pipeline state (M4)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sw-session-'));
    try {
      const path = join(dir, 'session.json');
      writeFileSync(path, JSON.stringify({ state: 'FOO', ctx: {} }), 'utf8');
      // Must throw a clean error (covered by loadSession's corrupt-file path)
      // instead of crashing legalNext/canAdvance with a raw TypeError later.
      expect(() => Pipeline.load(path)).toThrow(/not a pipeline state/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Pipeline decision recording (Phase 5)', () => {
  it('recordDesignApproval sets the flag and writes a decision audit event', () => {
    const p = new Pipeline();
    p.recordDesignApproval('alice');
    expect(p.context.designApproved).toBe(true);
    const decisions = p.auditLog().filter((e) => e.type === 'decision');
    expect(decisions).toHaveLength(1);
    expect(decisions[0].detail).toMatchObject({ decision: 'design-approved', by: 'alice' });
    expect(typeof decisions[0].at).toBe('string');
  });

  it('bindSpecs replaces specIds and audits the ids', () => {
    const p = new Pipeline({ specIds: ['old'] });
    p.bindSpecs(['s1', 's2'], 'bob');
    expect(p.context.specIds).toEqual(['s1', 's2']);
    const ev = p.auditLog().find((e) => e.type === 'decision');
    expect(ev?.detail).toMatchObject({ decision: 'specs-bound', ids: ['s1', 's2'], by: 'bob' });
  });

  it('bindSpecs without by records by: null', () => {
    const p = new Pipeline();
    p.bindSpecs(['s1']);
    const ev = p.auditLog().find((e) => e.type === 'decision');
    expect(ev?.detail).toMatchObject({ decision: 'specs-bound', by: null });
  });

  it('setPlan replaces tasks and audits the task count', () => {
    const p = new Pipeline({ tasks: [validTask] });
    const next: TaskBinding = { ...validTask, task_id: 't2', spec_ids: ['s2'] };
    p.setPlan([validTask, next], 'carol');
    expect(p.context.tasks).toHaveLength(2);
    const ev = p.auditLog().find((e) => e.type === 'decision');
    expect(ev?.detail).toMatchObject({ decision: 'plan-set', taskCount: 2, by: 'carol' });
  });

  it('recordReviewDone sets the flag and audits the reviewer', () => {
    const p = new Pipeline();
    p.recordReviewDone('dave');
    expect(p.context.reviewDone).toBe(true);
    const ev = p.auditLog().find((e) => e.type === 'decision');
    expect(ev?.detail).toMatchObject({ decision: 'review-done', by: 'dave' });
  });

  it('decisions unblock the gates they feed, end to end', () => {
    // The CLI-only happy path: decisions recorded via the new methods replace
    // direct ctx mutation from the Phase 2 test above.
    const p = new Pipeline();
    p.advance('CLARIFYING');
    p.recordDesignApproval('alice');
    p.advance('DESIGN_REVIEW');
    p.advance('SPEC_BINDING');
    p.bindSpecs(['s1'], 'bob');
    p.advance('PLANNING');
    p.setPlan([validTask], 'bob');
    expect(p.advance('READY_TO_IMPLEMENT').ok).toBe(true);
    p.advance('IMPLEMENTING');
    p.advance('VERIFYING');
    p.context.testsPassed = true;
    p.advance('REVIEWING');
    p.recordReviewDone('dave');
    expect(p.advance('FINISHING').ok).toBe(true);
    expect(p.state).toBe('FINISHING');
    expect(p.auditLog().filter((e) => e.type === 'decision')).toHaveLength(4);
  });

  it('decision fields survive a save/load round trip', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sw-session-'));
    try {
      const path = join(dir, 'session.json');
      const p = new Pipeline();
      p.recordDesignApproval('alice');
      p.bindSpecs(['s1', 's2'], 'bob');
      p.setPlan([validTask], 'bob');
      p.recordReviewDone('dave');
      p.save(path);
      const loaded = Pipeline.load(path);
      expect(loaded.context.designApproved).toBe(true);
      expect(loaded.context.specIds).toEqual(['s1', 's2']);
      expect(loaded.context.tasks).toEqual([validTask]);
      expect(loaded.context.reviewDone).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
describe('Pipeline fastpath recording (Phase 7)', () => {
  it('recordFastpath stores the record and audits the decision', () => {
    const p = new Pipeline();
    p.recordFastpath('alice', 'one-line comment typo fix', ['src/a.ts']);
    expect(p.context.fastPaths).toHaveLength(1);
    const rec = p.context.fastPaths[0]!;
    expect(rec.by).toBe('alice');
    expect(rec.reason).toBe('one-line comment typo fix');
    expect(rec.scope).toEqual(['src/a.ts']);
    expect(typeof rec.at).toBe('string');
    const ev = p.auditLog().find((e) => e.type === 'decision');
    expect(ev?.detail).toMatchObject({ decision: 'fastpath', by: 'alice', scope: ['src/a.ts'] });
  });

  it('recordFastpath with null scope round-trips through save/load', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sw-session-'));
    try {
      const path = join(dir, 'session.json');
      const p = new Pipeline();
      p.recordFastpath('bob', 'docs-only wording tweak', null);
      p.save(path);
      const loaded = Pipeline.load(path);
      expect(loaded.context.fastPaths).toHaveLength(1);
      expect(loaded.context.fastPaths[0]!.scope).toBeNull();
      // Audit events are in-memory only (save() persists state + ctx), so the
      // decision event is asserted pre-save in the first test above.
      expect(p.auditLog().find((e) => e.type === 'decision')?.detail).toMatchObject({
        decision: 'fastpath',
        by: 'bob',
        scope: null,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fastPaths defaults to an empty array for legacy sessions', () => {
    const p = new Pipeline();
    expect(p.context.fastPaths).toEqual([]);
  });
});

describe('Pipeline API guards (audit m8)', () => {
  it('recordDesignApproval rejects an empty by', () => {
    const p = new Pipeline();
    expect(() => p.recordDesignApproval('')).toThrow(/non-empty by/);
    expect(() => p.recordDesignApproval('   ')).toThrow(/non-empty by/);
  });

  it('bindSpecs rejects empty and non-string ids', () => {
    const p = new Pipeline();
    expect(() => p.bindSpecs([])).toThrow(/at least one spec id/);
    expect(() => p.bindSpecs([''])).toThrow(/non-empty string ids/);
    expect(() => p.bindSpecs([42 as unknown as string])).toThrow(/non-empty string ids/);
  });

  it('recordReviewDone rejects an empty by', () => {
    const p = new Pipeline();
    expect(() => p.recordReviewDone('')).toThrow(/non-empty by/);
  });

  it('recordFastpath enforces by and the minimum reason length', () => {
    const p = new Pipeline();
    expect(() => p.recordFastpath('', 'a reasonably long reason', null)).toThrow(/non-empty by/);
    expect(() => p.recordFastpath('alice', 'short', null)).toThrow(/at least/);
  });

  it('setPlan copies the tasks array (no reference leak)', () => {
    const p = new Pipeline();
    const tasks = [validTask];
    p.setPlan(tasks, 'bob');
    tasks.push({ ...validTask, task_id: 't2' });
    expect(p.context.tasks).toHaveLength(1);
  });

  it('auditLog returns a copy (mutating it cannot alter the trail)', () => {
    const p = new Pipeline();
    p.recordDesignApproval('alice');
    const log = p.auditLog();
    log.length = 0;
    expect(p.auditLog()).toHaveLength(1);
  });
});
