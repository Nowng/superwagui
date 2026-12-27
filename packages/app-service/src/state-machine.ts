import type { PipelineState } from '@superwagui/core';

export const PIPELINE_STATES: readonly PipelineState[] = [
  'IDLE',
  'CLARIFYING',
  'DESIGN_REVIEW',
  'SPEC_BINDING',
  'PLANNING',
  'READY_TO_IMPLEMENT',
  'IMPLEMENTING',
  'VERIFYING',
  'REVIEWING',
  'FINISHING',
  'DONE',
] as const;

// The only legal edges of the superwagui pipeline (docs/specs/03 §4.3).
// Forward edges plus reject/fallback edges; DONE is terminal.
export const LEGAL_TRANSITIONS: Record<PipelineState, readonly PipelineState[]> = {
  IDLE: ['CLARIFYING'],
  CLARIFYING: ['DESIGN_REVIEW'],
  DESIGN_REVIEW: ['SPEC_BINDING', 'CLARIFYING'],
  SPEC_BINDING: ['PLANNING'],
  PLANNING: ['READY_TO_IMPLEMENT'],
  READY_TO_IMPLEMENT: ['IMPLEMENTING'],
  IMPLEMENTING: ['VERIFYING'],
  VERIFYING: ['REVIEWING', 'IMPLEMENTING'],
  REVIEWING: ['FINISHING', 'VERIFYING'],
  FINISHING: ['DONE'],
  DONE: [],
};

export function canAdvance(from: PipelineState, to: PipelineState): boolean {
  // ?? [] : defense in depth — an unknown `from` (corrupt session file) yields
  // no legal transitions instead of a TypeError (M4).
  return (LEGAL_TRANSITIONS[from] ?? []).includes(to);
}

export function legalNext(from: PipelineState): PipelineState[] {
  return [...(LEGAL_TRANSITIONS[from] ?? [])];
}