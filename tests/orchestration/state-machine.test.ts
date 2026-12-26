import { describe, it, expect } from 'vitest';
import { PIPELINE_STATES, LEGAL_TRANSITIONS, canAdvance, legalNext } from '@superwagui/orchestration';

describe('canAdvance', () => {
  it('allows forward edges', () => {
    expect(canAdvance('IDLE', 'CLARIFYING')).toBe(true);
    expect(canAdvance('SPEC_BINDING', 'PLANNING')).toBe(true);
    expect(canAdvance('FINISHING', 'DONE')).toBe(true);
  });

  it('rejects skips and jumps', () => {
    expect(canAdvance('IDLE', 'PLANNING')).toBe(false);
    expect(canAdvance('CLARIFYING', 'SPEC_BINDING')).toBe(false);
    expect(canAdvance('IDLE', 'DONE')).toBe(false);
  });

  it('allows reject + fallback edges', () => {
    expect(canAdvance('DESIGN_REVIEW', 'CLARIFYING')).toBe(true);
    expect(canAdvance('VERIFYING', 'IMPLEMENTING')).toBe(true);
    expect(canAdvance('REVIEWING', 'VERIFYING')).toBe(true);
  });

  it('treats DONE as terminal', () => {
    expect(canAdvance('DONE', 'IDLE')).toBe(false);
    expect(LEGAL_TRANSITIONS.DONE).toEqual([]);
  });

  it('supports a repeatable reject loop', () => {
    for (let i = 1; i <= 5; i++) {
      expect(canAdvance('DESIGN_REVIEW', 'CLARIFYING')).toBe(true);
      expect(canAdvance('CLARIFYING', 'DESIGN_REVIEW')).toBe(true);
    }
  });

  it('lists all legal next states', () => {
    expect(legalNext('VERIFYING')).toEqual(['REVIEWING', 'IMPLEMENTING']);
  });

  it('declares exactly the 11 pipeline states', () => {
    expect(PIPELINE_STATES).toHaveLength(11);
    expect(Object.keys(LEGAL_TRANSITIONS)).toHaveLength(11);
  });
});