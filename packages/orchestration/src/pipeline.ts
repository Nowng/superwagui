import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  AuditEvent,
  GateId,
  GateOutcome,
  OverrideRecord,
  PipelineContext,
  PipelineState,
  TaskBinding,
  TransitionResult,
} from '@superwagui/core';
import { PIPELINE_STATES, canAdvance, legalNext } from './state-machine.js';
import { GATE_BY_TARGET, evaluateGates } from './gates.js';
import { applyVerification, type VerificationReport } from './verification.js';

// m8 fix: the CLI enforces these recording rules (cli.ts); mirror them at the
// API level so direct callers cannot bypass the audit requirements.
export const FASTPATH_MIN_REASON = 10;

function requireWho(method: string, by: string): void {
  if (typeof by !== 'string' || by.trim().length === 0) {
    throw new Error(`${method} requires a non-empty by`);
  }
}

export interface StatusReport {
  state: PipelineState;
  legalNext: PipelineState[];
  blocked: { to: PipelineState; gates: { id: GateId; reason?: string }[] }[];
}

export class Pipeline {
  private _state: PipelineState;
  private _ctx: PipelineContext;
  private _audit: AuditEvent[] = [];

  // The constructor intentionally does NOT enforce legality or gates — any
  // initial state is allowed (tests and Pipeline.load rely on this). Only
  // advance() performs the legality check and gate evaluation.
  constructor(ctx: Partial<PipelineContext> & { state?: PipelineState } = {}) {
    // Destructure `state` out so it never leaks into _ctx: save() persists
    // ctx, and a stale ctx.state would clobber the top-level state on load.
    const { state, ...rest } = ctx;
    this._state = state ?? 'IDLE';
    this._ctx = {
      designApproved: false,
      specIds: [],
      tasks: [],
      overrides: [],
      fastPaths: [],
      ...rest,
    };
  }

  get state(): PipelineState {
    return this._state;
  }

  get context(): PipelineContext {
    return this._ctx;
  }

  get legalNext(): PipelineState[] {
    return legalNext(this._state);
  }

  advance(to: PipelineState): TransitionResult {
    const from = this._state;
    if (!canAdvance(from, to)) {
      return {
        ok: false,
        code: 'ILLEGAL_TRANSITION',
        message: `${from} → ${to} is not a legal transition`,
        current: from,
      };
    }
    const gates = GATE_BY_TARGET[to] ?? [];
    const outcomes = evaluateGates(gates, this._ctx);
    const failures = outcomes
      .map((o, i) => ({ o, id: gates[i] }))
      .filter((x) => !x.o.passed);
    if (failures.length > 0) {
      return {
        ok: false,
        code: 'GATE_BLOCKED',
        message: `gate(s) ${failures.map((f) => f.id).join(', ')} blocked ${to}`,
        current: from,
      };
    }
    // Success: mutate state, then audit. No partial transitions.
    this._state = to;
    this._audit.push({
      type: 'advance',
      at: new Date().toISOString(),
      detail: { from, to },
    });
    return { ok: true, from, to };
  }

  // Upstream decision (c): addOverride both records the override on the
  // context AND writes a distinct `override` audit event, so overrides are
  // always visible in the audit log.
  addOverride(record: OverrideRecord): void {
    this._ctx.overrides.push(record);
    this.recordAudit({
      type: 'override',
      at: record.at,
      detail: { gate: record.gate, by: record.by, reason: record.reason },
    });
  }

  recordAudit(event: AuditEvent): void {
    this._audit.push(event);
  }

  // Phase 5: decision recording. The CLI-only happy path needs a way to put
  // upstream decisions (design approved, specs bound, plan set, review done)
  // into the context the gates consume. Each method mutates the context and
  // writes a distinct `decision` audit event, mirroring addOverride.
  recordDesignApproval(by: string): void {
    requireWho('recordDesignApproval', by);
    this._ctx.designApproved = true;
    this.recordAudit({
      type: 'decision',
      at: new Date().toISOString(),
      detail: { decision: 'design-approved', by },
    });
  }

  bindSpecs(ids: string[], by?: string): void {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new Error('bindSpecs requires at least one spec id');
    }
    if (ids.some((id) => typeof id !== 'string' || id.trim().length === 0)) {
      throw new Error('bindSpecs requires non-empty string ids');
    }
    this._ctx.specIds = [...ids];
    this.recordAudit({
      type: 'decision',
      at: new Date().toISOString(),
      detail: { decision: 'specs-bound', ids: [...ids], by: by ?? null },
    });
  }

  setPlan(tasks: TaskBinding[], by?: string): void {
    // m8: defensive copy — the caller's array must not alias session state.
    this._ctx.tasks = [...tasks];
    this.recordAudit({
      type: 'decision',
      at: new Date().toISOString(),
      detail: { decision: 'plan-set', taskCount: tasks.length, by: by ?? null },
    });
  }

  recordReviewDone(by: string): void {
    requireWho('recordReviewDone', by);
    this._ctx.reviewDone = true;
    this.recordAudit({
      type: 'decision',
      at: new Date().toISOString(),
      detail: { decision: 'review-done', by },
    });
  }

  // Phase 7: fast-path decision recording (docs/specs/03 §3.3). The record
  // lives on the context (durable across save/load, like overrides) AND
  // writes a `decision` audit event. Scope is null when not supplied.
  recordFastpath(by: string, reason: string, scope: string[] | null): void {
    requireWho('recordFastpath', by);
    if (typeof reason !== 'string' || reason.trim().length < FASTPATH_MIN_REASON) {
      throw new Error(
        `recordFastpath requires a reason of at least ${FASTPATH_MIN_REASON} characters`,
      );
    }
    const record = {
      at: new Date().toISOString(),
      by,
      reason,
      scope: scope ? [...scope] : null,
    };
    this._ctx.fastPaths.push(record);
    this.recordAudit({
      type: 'decision',
      at: record.at,
      detail: { decision: 'fastpath', by, reason, scope: record.scope },
    });
  }

  // Phase 3: fold a verification report into the context flags the gates
  // consume, and leave an audit trace of what was checked.
  recordVerification(report: VerificationReport): void {
    Object.assign(this._ctx, applyVerification(report));
    this.recordAudit({
      type: 'verify',
      at: new Date().toISOString(),
      detail: {
        ok: report.ok,
        checks: report.checks.map((c) => ({ id: c.id, passed: c.passed })),
      },
    });
  }

  auditLog(): AuditEvent[] {
    // m8: return a copy — callers must not be able to mutate the audit trail.
    return [...this._audit];
  }

  // Phase 1 choice: JSON session file at .superwagui/session.json.
  // Future phases may swap the persistence backend.
  // Note: JSON drops non-serializable ctx members (e.g. specExists function).
  save(path: string): void {
    mkdirSync(dirname(path), { recursive: true });
    // m9: tmp+rename so a crash/ENOSPC mid-write cannot truncate the session
    // (mirrors spec-core's own persistence).
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ state: this._state, ctx: this._ctx }, null, 2), 'utf8');
    renameSync(tmp, path);
  }

  static load(path: string): Pipeline {
    const raw = readFileSync(path, 'utf8');
    const data = JSON.parse(raw) as { state?: PipelineState; ctx?: Partial<PipelineContext> };
    if (!data || typeof data !== 'object' || !data.state) {
      throw new Error(`invalid session file: ${path}`);
    }
    // M4 fix: a structurally valid file with an unknown state (e.g. after a
    // version downgrade) must be rejected here — not crash legalNext with a
    // raw TypeError later. loadSession's corrupt-file path then covers it.
    if (!PIPELINE_STATES.includes(data.state)) {
      throw new Error(
        `invalid session file: ${path} — state "${data.state}" is not a pipeline state (expected one of ${PIPELINE_STATES.join(', ')})`,
      );
    }
    // state last: a legacy session file may carry a stale ctx.state; the
    // top-level state is authoritative.
    return new Pipeline({ ...(data.ctx ?? {}), state: data.state });
  }

  // Answers "which next states are reachable and what blocks the rest"
  // (Review Focus #5).
  status(): StatusReport {
    const next = legalNext(this._state);
    const blocked: StatusReport['blocked'] = [];
    for (const to of next) {
      const gates = GATE_BY_TARGET[to] ?? [];
      if (gates.length === 0) continue;
      const outcomes = evaluateGates(gates, this._ctx);
      const failures: { id: GateId; reason?: string }[] = [];
      outcomes.forEach((o: GateOutcome, i: number) => {
        if (!o.passed) failures.push({ id: gates[i], reason: o.reason });
      });
      if (failures.length > 0) blocked.push({ to, gates: failures });
    }
    return { state: this._state, legalNext: next, blocked };
  }
}