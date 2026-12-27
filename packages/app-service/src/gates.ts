// Phase 3: gates consume real verification results (see verification.ts and
// the `spwg verify` CLI). GATE_BY_TARGET below is unchanged from Phase 1 —
// what changed is that the flags are now produced by real backends instead
// of hand-set placeholders.
import type { GateId, GateOutcome, PipelineContext, PipelineState } from '@superwagui/core';
import { validatePlanBinding } from './spec-binding.js';

// An override only counts when it is a complete, attributable record: the
// gate must match and by/reason/at must all be non-empty. (Phase 1's
// `reason.includes('override')` hack is gone — any substantive reason text
// is fine as long as a human owns it.)
function hasValidOverride(ctx: PipelineContext, gate: GateId): boolean {
  return ctx.overrides.some(
    (o) =>
      o.gate === gate &&
      o.by.trim().length > 0 &&
      o.reason.trim().length > 0 &&
      o.at.trim().length > 0,
  );
}

export interface Gate {
  id: GateId;
  evaluate: (ctx: PipelineContext) => GateOutcome;
}

export const GATES: Record<GateId, Gate> = {
  has_approved_design: {
    id: 'has_approved_design',
    evaluate: (ctx) =>
      ctx.designApproved
        ? { passed: true }
        : { passed: false, reason: 'design has not been approved' },
  },
  specs_bound: {
    id: 'specs_bound',
    evaluate: (ctx) =>
      ctx.specIds.length > 0
        ? { passed: true }
        : { passed: false, reason: 'no specs bound yet' },
  },
  plan_has_spec_ids: {
    id: 'plan_has_spec_ids',
    evaluate: (ctx) => {
      // Shared with the `validate-plan` CLI (Task 2) via validatePlanBinding.
      // An empty plan is a vacuous truth for `every` — it must FAIL (Review Focus #2).
      // m7: cross-check task spec_ids against the session's bound ids when
      // any are bound (structural-only when none — specs_bound fails then).
      const result = validatePlanBinding(
        ctx.tasks,
        ctx.specIds.length > 0 ? ctx.specIds : undefined,
      );
      if (!result.ok) {
        return { passed: false, reason: result.errors[0] };
      }
      // specExists callback (when provided) checks ids against the live store.
      if (ctx.specExists) {
        for (const task of ctx.tasks) {
          for (const specId of task.spec_ids) {
            if (!ctx.specExists(specId)) {
              return { passed: false, reason: `task ${task.task_id} references unknown spec ${specId}` };
            }
          }
        }
      }
      return { passed: true };
    },
  },
  tests_pass: {
    id: 'tests_pass',
    evaluate: (ctx) =>
      ctx.testsPassed === true
        ? { passed: true }
        : { passed: false, reason: 'tests have not passed' },
  },
  citations_ok: {
    id: 'citations_ok',
    evaluate: (ctx) =>
      ctx.citationsPassed === true || hasValidOverride(ctx, 'citations_ok')
        ? { passed: true }
        : { passed: false, reason: 'citations are not verified (add an override to proceed)' },
  },
  no_blocking_drift: {
    id: 'no_blocking_drift',
    evaluate: (ctx) =>
      ctx.driftPassed === true || hasValidOverride(ctx, 'no_blocking_drift')
        ? { passed: true }
        : { passed: false, reason: 'blocking drift present (add an override to proceed)' },
  },
  review_done: {
    id: 'review_done',
    evaluate: (ctx) =>
      ctx.reviewDone === true
        ? { passed: true }
        : { passed: false, reason: 'review has not been completed' },
  },
};

// Only evidence-based gates accept human overrides (docs/specs/06 §6.4):
// citations_ok and no_blocking_drift. tests_pass and the decision gates
// (has_approved_design, specs_bound, plan_has_spec_ids, review_done) must be
// fixed, not overridden — an override there would be a silent no-op.
export const OVERRIDABLE_GATES = ['citations_ok', 'no_blocking_drift'] as const satisfies readonly GateId[];

export function evaluateGate(id: GateId, ctx: PipelineContext): GateOutcome {
  return GATES[id].evaluate(ctx);
}

export function evaluateGates(ids: GateId[], ctx: PipelineContext): GateOutcome[] {
  return ids.map((id) => evaluateGate(id, ctx));
}

// Which gates must pass to enter each pipeline state (Phase 1 simplification —
// see note at top of file).
export const GATE_BY_TARGET: Partial<Record<PipelineState, GateId[]>> = {
  SPEC_BINDING: ['has_approved_design'],
  PLANNING: ['specs_bound'],
  READY_TO_IMPLEMENT: ['plan_has_spec_ids'],
  REVIEWING: ['tests_pass'],
  FINISHING: ['review_done'],
  DONE: ['citations_ok', 'no_blocking_drift'],
};