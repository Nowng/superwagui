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
  overrides: OverrideRecord[];
  // Phase 3 wires real backends; optional seams keep Phase 1 testable with mocks.
  testsPass?: boolean;
  citationsOk?: boolean;
  blockingDrift?: boolean;
  reviewDone?: boolean;
  specExists?: (specId: string) => boolean;
}

export interface AuditEvent {
  type: 'advance' | 'override' | 'reject' | 'create';
  at: string; // ISO 8601
  detail?: Record<string, unknown>;
}

export type TransitionResult =
  | { ok: true; from: PipelineState; to: PipelineState }
  | { ok: false; code: 'ILLEGAL_TRANSITION' | 'GATE_FAILED'; message: string; current: PipelineState };