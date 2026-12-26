// Core types for superwagui orchestration.
// Task 2: pure types only — no runtime behavior, no wagui dependency.

export type PipelineState =
  | 'IDLE'
  | 'CLARIFYING'
  | 'DESIGN_REVIEW'
  | 'SPEC_BINDING'
  | 'PLANNING'
  | 'READY_TO_IMPLEMENT'
  | 'IMPLEMENTING'
  | 'VERIFYING'
  | 'REVIEWING'
  | 'FINISHING'
  | 'DONE';

export type GateId =
  | 'has_approved_design'
  | 'specs_bound'
  | 'plan_has_spec_ids'
  | 'tests_pass'
  | 'citations_ok'
  | 'no_blocking_drift'
  | 'review_done';

export interface GateOutcome {
  passed: boolean;
  reason?: string;
}

export interface TaskBinding {
  task_id: string;
  title: string;
  files: string[];
  spec_ids: string[];
  verification: string;
}

export interface OverrideRecord {
  gate: GateId;
  by: string;
  reason: string;
  at: string; // ISO 8601
}

export interface PipelineContext {
  designApproved: boolean;
  specIds: string[];
  tasks: TaskBinding[];
  testsPassed?: boolean;
  citationsPassed?: boolean;
  driftPassed?: boolean;
  reviewDone?: boolean;
  overrides: OverrideRecord[];
  specExists?: (specId: string) => boolean;
}

export interface AuditEvent {
  type: string;
  at: string; // ISO 8601
  detail?: Record<string, unknown>;
}

export type TransitionErrorCode = 'ILLEGAL_TRANSITION' | 'GATE_BLOCKED';

export type TransitionResult =
  | { ok: true; from: PipelineState; to: PipelineState }
  | { ok: false; code: string; message: string; current: PipelineState };