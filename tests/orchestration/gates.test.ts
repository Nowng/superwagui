import { describe, it, expect } from 'vitest';
import type { PipelineContext, TaskBinding } from '@superwagui/core';
import {
  GATES,
  GATE_BY_TARGET,
  evaluateGate,
  evaluateGates,
} from '@superwagui/orchestration';

function baseCtx(overrides: Partial<PipelineContext> = {}): PipelineContext {
  const task: TaskBinding = {
    task_id: 't1',
    title: 'do the thing',
    files: ['src/a.ts'],
    spec_ids: ['s1'],
    verification: 'pnpm test',
  };
  return {
    designApproved: true,
    specIds: ['s1'],
    tasks: [task],
    overrides: [],
    fastPaths: [],
    ...overrides,
  };
}

describe('has_approved_design', () => {
  it('passes when designApproved is true', () => {
    expect(evaluateGate('has_approved_design', baseCtx()).passed).toBe(true);
  });
  it('fails when designApproved is false', () => {
    const r = evaluateGate('has_approved_design', baseCtx({ designApproved: false }));
    expect(r.passed).toBe(false);
    expect(r.reason).toBeDefined();
  });
});

describe('specs_bound', () => {
  it('passes when specIds is non-empty', () => {
    expect(evaluateGate('specs_bound', baseCtx()).passed).toBe(true);
  });
  it('fails when specIds is empty', () => {
    expect(evaluateGate('specs_bound', baseCtx({ specIds: [] })).passed).toBe(false);
  });
});

describe('plan_has_spec_ids', () => {
  it('passes when every task has spec ids', () => {
    expect(evaluateGate('plan_has_spec_ids', baseCtx()).passed).toBe(true);
  });

  it('fails on empty tasks array (no vacuous truth)', () => {
    expect(evaluateGate('plan_has_spec_ids', baseCtx({ tasks: [] })).passed).toBe(false);
  });

  it('fails when a task has no spec ids', () => {
    const bad: TaskBinding = { ...baseCtx().tasks[0], spec_ids: [] };
    expect(evaluateGate('plan_has_spec_ids', baseCtx({ tasks: [bad] })).passed).toBe(false);
  });

  it('fails when a task references a spec id not bound in the session (m7)', () => {
    const ctx = baseCtx({ tasks: [{ ...baseCtx().tasks[0], spec_ids: ['sX'] }] });
    expect(evaluateGate('plan_has_spec_ids', ctx).passed).toBe(false);
  });

  it('stays structural when no spec ids are bound (specs_bound fails instead)', () => {
    const task: TaskBinding = {
      task_id: 't1', title: 'x', files: ['a.ts'], spec_ids: ['s1'], verification: 'pnpm test',
    };
    expect(evaluateGate('plan_has_spec_ids', baseCtx({ specIds: [], tasks: [task] })).passed).toBe(true);
  });

  it('checks specExists when provided', () => {
    const ctx = baseCtx();
    const strict = baseCtx({ specExists: (id) => id === 's1' });
    const lenient = baseCtx({ specExists: () => true });
    expect(evaluateGate('plan_has_spec_ids', strict).passed).toBe(true);
    expect(evaluateGate('plan_has_spec_ids', lenient).passed).toBe(true);
    const missing = baseCtx({
      specExists: (id) => id !== 's1',
      tasks: [{ ...ctx.tasks[0], spec_ids: ['s1', 'sX'] }],
    });
    expect(evaluateGate('plan_has_spec_ids', missing).passed).toBe(false);
  });
});

describe('tests_pass', () => {
  it('passes only when testsPassed is true', () => {
    expect(evaluateGate('tests_pass', baseCtx({ testsPassed: true })).passed).toBe(true);
    expect(evaluateGate('tests_pass', baseCtx({ testsPassed: false })).passed).toBe(false);
    expect(evaluateGate('tests_pass', baseCtx()).passed).toBe(false);
  });
});

describe('override-supported gates', () => {
  const ov = { gate: 'citations_ok' as const, by: 'user', reason: 'override: accepted risk', at: '2026-12-26T00:00:00Z' };

  it('citations_ok passes when citationsPassed is true', () => {
    expect(evaluateGate('citations_ok', baseCtx({ citationsPassed: true })).passed).toBe(true);
  });
  it('citations_ok fails without flag and without override', () => {
    expect(evaluateGate('citations_ok', baseCtx()).passed).toBe(false);
  });
  it('citations_ok passes with matching override', () => {
    const r = evaluateGate('citations_ok', baseCtx({ overrides: [ov] }));
    expect(r.passed).toBe(true);
  });
  it('no_blocking_drift fails without flag and override, passes with either', () => {
    expect(evaluateGate('no_blocking_drift', baseCtx()).passed).toBe(false);
    expect(evaluateGate('no_blocking_drift', baseCtx({ driftPassed: true })).passed).toBe(true);
    const driftOv = { ...ov, gate: 'no_blocking_drift' as const };
    expect(evaluateGate('no_blocking_drift', baseCtx({ overrides: [driftOv] })).passed).toBe(true);
  });

  // Phase 3 hardening: any substantive reason counts as long as the record
  // is complete and attributable — no 'override:' keyword requirement.
  it('citations_ok passes with any substantive reason (no keyword hack)', () => {
    const r = evaluateGate(
      'citations_ok',
      baseCtx({ overrides: [{ ...ov, reason: 'digest lag accepted by tech lead' }] }),
    );
    expect(r.passed).toBe(true);
  });

  it('incomplete override records do NOT count', () => {
    const incomplete = [
      { ...ov, reason: '   ' }, // blank reason
      { ...ov, by: '' }, // no operator
      { ...ov, at: '' }, // no timestamp
    ];
    for (const bad of incomplete) {
      expect(evaluateGate('citations_ok', baseCtx({ overrides: [bad] })).passed).toBe(false);
    }
  });

  it('override for a different gate does not leak across gates', () => {
    const r = evaluateGate(
      'citations_ok',
      baseCtx({ overrides: [{ ...ov, gate: 'no_blocking_drift' }] }),
    );
    expect(r.passed).toBe(false);
  });
});

describe('review_done', () => {
  it('passes only when reviewDone is true', () => {
    expect(evaluateGate('review_done', baseCtx({ reviewDone: true })).passed).toBe(true);
    expect(evaluateGate('review_done', baseCtx()).passed).toBe(false);
  });
});

describe('registry and mapping', () => {
  it('declares exactly 7 gates', () => {
    expect(Object.keys(GATES)).toHaveLength(7);
  });

  it('evaluateGates returns one outcome per id and short-circuits semantics per gate', () => {
    const outs = evaluateGates(['has_approved_design', 'specs_bound'], baseCtx());
    expect(outs).toHaveLength(2);
    expect(outs.every((o) => o.passed)).toBe(true);
  });

  it('GATE_BY_TARGET maps the approved Phase 1 targets', () => {
    expect(GATE_BY_TARGET.SPEC_BINDING).toEqual(['has_approved_design']);
    expect(GATE_BY_TARGET.PLANNING).toEqual(['specs_bound']);
    expect(GATE_BY_TARGET.READY_TO_IMPLEMENT).toEqual(['plan_has_spec_ids']);
    expect(GATE_BY_TARGET.REVIEWING).toEqual(['tests_pass']);
    expect(GATE_BY_TARGET.FINISHING).toEqual(['review_done']);
    expect(GATE_BY_TARGET.DONE).toEqual(['citations_ok', 'no_blocking_drift']);
  });
});