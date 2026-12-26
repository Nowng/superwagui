import { describe, it, expect } from 'vitest';
import type { PipelineContext, TaskBinding } from '@superwagui/core';
import {
  normalizeSpecDraft,
  validateSpecDrafts,
  validatePlanBinding,
  evaluateGate,
} from '@superwagui/orchestration';

function task(over: Partial<TaskBinding> = {}): TaskBinding {
  return {
    task_id: 't1',
    title: 'do the thing',
    files: ['src/a.ts'],
    spec_ids: ['s1'],
    verification: 'pnpm test',
    ...over,
  };
}

describe('normalizeSpecDraft', () => {
  it('accepts a minimal draft and fills defaults', () => {
    const r = normalizeSpecDraft({ id: 'auth.login', title: 'successful login creates a session' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.node).toMatchObject({
      id: 'auth.login',
      title: 'successful login creates a session',
      type: 'requirement',
      nature: 'technical',
      origin: 'explicit',
      confidence: 0.5,
      status: 'generated',
      sources: [],
      edges: [],
      review: [],
    });
    expect(r.value.note).toContain('bound from design');
  });

  it('carries body through only when provided', () => {
    const withBody = normalizeSpecDraft({ id: 'a.b', title: 't', body: 'WHEN x THE SYSTEM y' });
    expect(withBody.ok && withBody.value.body).toBe('WHEN x THE SYSTEM y');
    const noBody = normalizeSpecDraft({ id: 'a.b', title: 't' });
    expect(noBody.ok && noBody.value.body).toBeUndefined();
  });

  it('rejects invalid id format and includes the id in the error', () => {
    const r = normalizeSpecDraft({ id: 'Auth.Login', title: 't' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('invalid spec id') && e.includes('Auth.Login'))).toBe(true);
  });

  it('rejects status confirmed at bind time', () => {
    const r = normalizeSpecDraft({ id: 'a.b', title: 't', status: 'confirmed' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('not allowed at bind time'))).toBe(true);
  });

  it('rejects confidence outside 0..1', () => {
    const r = normalizeSpecDraft({ id: 'a.b', title: 't', confidence: 1.5 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('confidence'))).toBe(true);
  });

  it('rejects unknown type value', () => {
    const r = normalizeSpecDraft({ id: 'a.b', title: 't', type: 'banana' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('type'))).toBe(true);
  });
});

describe('validateSpecDrafts', () => {
  it('accepts a valid batch', () => {
    const r = validateSpecDrafts([
      { id: 'a.one', title: 't1' },
      { id: 'a.two', title: 't2' },
    ]);
    expect(r.ok).toBe(true);
  });

  it('rejects duplicate ids across drafts', () => {
    const r = validateSpecDrafts([
      { id: 'a.dup', title: 't1' },
      { id: 'a.dup', title: 't2' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('duplicate spec id') && e.includes('a.dup'))).toBe(true);
  });

  it('rejects non-array input', () => {
    expect(validateSpecDrafts('not-an-array').ok).toBe(false);
  });
});

describe('validatePlanBinding', () => {
  it('fails an empty plan with the exact gate message', () => {
    const r = validatePlanBinding([]);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(['plan has no tasks']);
  });

  it('fails a task without spec ids', () => {
    const r = validatePlanBinding([task({ spec_ids: [] })]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('has no spec ids'))).toBe(true);
  });

  it('fails unknown spec references when knownSpecIds provided', () => {
    const r = validatePlanBinding([task()], ['s1']);
    expect(r.ok).toBe(true);
    const bad = validatePlanBinding([task({ spec_ids: ['sX'] })], ['s1']);
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.errors.some((e) => e.includes('references unknown spec') && e.includes('sX'))).toBe(true);
  });

  it('passes when every task binds known specs', () => {
    expect(validatePlanBinding([task(), task({ task_id: 't2', spec_ids: ['s2'] })], ['s1', 's2']).ok).toBe(true);
  });

  it('rejects malformed task entries instead of crashing (M3)', () => {
    const malformed = [null, 'nope', { task_id: 't1' }, { spec_ids: 's1' }] as unknown as TaskBinding[];
    const r = validatePlanBinding(malformed);
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(4);
    expect(r.errors.every((e) => e.includes('malformed'))).toBe(true);
    // Entries without a usable task_id fall back to a positional label.
    expect(r.errors[0]).toContain('#0');
    expect(r.errors[2]).toContain('t1');
    expect(r.errors[3]).toContain('#3');
  });
});

describe('plan_has_spec_ids gate wiring', () => {
  it('keeps the existing failure messages after refactor', () => {
    const ctx: PipelineContext = {
      designApproved: true,
      specIds: [],
      tasks: [],
      overrides: [],
      fastPaths: [],
    };
    const r = evaluateGate('plan_has_spec_ids', ctx);
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('plan has no tasks');
  });
});