import { describe, it, expect } from 'vitest';
import type {
  PipelineState,
  GateId,
  GateOutcome,
  TaskBinding,
  OverrideRecord,
  PipelineContext,
  AuditEvent,
  TransitionResult,
} from '@superwagui/core';

describe('core types', () => {
  it('constructs a valid PipelineContext', () => {
    const ctx: PipelineContext = {
      designApproved: true,
      specIds: ['s1'],
      tasks: [],
      overrides: [],
      fastPaths: [],
    };
    expect(ctx.designApproved).toBe(true);
    expect(ctx.specIds).toEqual(['s1']);
  });

  it('constructs a TaskBinding', () => {
    const task: TaskBinding = {
      task_id: 't1',
      title: 'do the thing',
      files: ['src/a.ts'],
      spec_ids: ['s1'],
      verification: 'pnpm test',
    };
    expect(task.spec_ids).toEqual(['s1']);
  });

  it('constructs an OverrideRecord', () => {
    const ov: OverrideRecord = { gate: 'citations_ok', by: 'user', reason: 'r', at: '2026-12-26T00:00:00Z' };
    expect(ov.gate).toBe('citations_ok');
  });

  it('accepts both TransitionResult variants', () => {
    const ok: TransitionResult = { ok: true, from: 'IDLE', to: 'CLARIFYING' };
    const bad: TransitionResult = { ok: false, code: 'ILLEGAL_TRANSITION', message: 'no', current: 'IDLE' };
    expect(ok.ok).toBe(true);
    expect(bad.code).toBe('ILLEGAL_TRANSITION');
  });

  it('covers the full PipelineState and GateId unions', () => {
    const states: PipelineState[] = [
      'IDLE', 'CLARIFYING', 'DESIGN_REVIEW', 'SPEC_BINDING', 'PLANNING',
      'READY_TO_IMPLEMENT', 'IMPLEMENTING', 'VERIFYING', 'REVIEWING', 'FINISHING', 'DONE',
    ];
    const gates: GateId[] = [
      'has_approved_design', 'specs_bound', 'plan_has_spec_ids',
      'tests_pass', 'citations_ok', 'no_blocking_drift', 'review_done',
    ];
    expect(states).toHaveLength(11);
    expect(gates).toHaveLength(7);
  });

  it('constructs GateOutcome and AuditEvent', () => {
    const outcome: GateOutcome = { passed: false, reason: 'blocked' };
    const event: AuditEvent = { type: 'advance', at: '2026-12-26T00:00:00Z', detail: { to: 'PLANNING' } };
    expect(outcome.passed).toBe(false);
    expect(event.detail?.to).toBe('PLANNING');
  });
});