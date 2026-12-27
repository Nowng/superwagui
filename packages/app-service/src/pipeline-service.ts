// v1.1 WS1/T4: PipelineService — the single owner of pipeline session
// semantics shared by every surface. Shells keep only argument parsing,
// exit codes, and output formatting (spec v1-1.ws1.thin-shells); session
// read/write, advance, record, override, and status/legalNext logic lives
// here (spec v1-1.ws1.pipeline-service).
//
// Every mutator follows load → mutate → save: the session file is only
// written when the operation succeeds, so failed calls (illegal transition,
// blocked gate, validation error) never leave a partial session behind.
// The audit trail stays in-memory per call, matching the CLI's
// long-standing semantics.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { GateId, PipelineState, TaskBinding, TransitionResult } from '@superwagui/core';
import { GATE_BY_TARGET, GATES, OVERRIDABLE_GATES, evaluateGates } from './gates.js';
import { Pipeline, type StatusReport } from './pipeline.js';
import { legalNext } from './state-machine.js';
import type { VerificationReport } from './verification.js';

const SESSION_RELATIVE = join('.superwagui', 'session.json');

/** Thrown by PipelineService.load for unreadable or corrupt session files.
 *  The message preserves the raw loader text so shells can surface it
 *  verbatim (the CLI's "session file corrupt: ..." line, exit 1). */
export class SessionCorruptError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(message);
    this.name = 'SessionCorruptError';
    this.path = path;
  }
}

export interface AdvanceOutcome {
  result: TransitionResult;
  pipeline: Pipeline;
}

/** The failure shape of an advance attempt — what
 *  PipelineService.describeAdvanceFailure consumes (v1.1 WS3/T9). */
export type AdvanceFailure = Extract<TransitionResult, { ok: false }>;

export class PipelineService {
  private readonly root: string;

  constructor(root: string = process.cwd()) {
    this.root = root;
  }

  /** Absolute path of the session file this service reads and writes. */
  get sessionPath(): string {
    return join(this.root, SESSION_RELATIVE);
  }

  /** Load the session. A missing file yields a fresh IDLE pipeline and
   *  writes nothing; a corrupt file throws SessionCorruptError. */
  load(): Pipeline {
    if (!existsSync(this.sessionPath)) return new Pipeline();
    try {
      return Pipeline.load(this.sessionPath);
    } catch (error) {
      throw new SessionCorruptError(this.sessionPath, (error as Error).message);
    }
  }

  /** Read-only status: current state, legal next states, and the gates
   *  blocking each of them. Never writes the session file. */
  status(): StatusReport {
    return this.load().status();
  }

  /** Attempt a transition. The session is persisted only on success. */
  advance(to: PipelineState): AdvanceOutcome {
    const pipeline = this.load();
    const result = pipeline.advance(to);
    if (result.ok) {
      pipeline.save(this.sessionPath);
    }
    return { result, pipeline };
  }

  /** Failure description for a failed advance — mirrors the CLI's stdout
   *  text exactly (spec v1-1.ws1.thin-shells): illegal transitions report
   *  the current state and legal next states; gate blocks list the target's
   *  failing gates with their reasons. Shells format, never re-derive. */
  describeAdvanceFailure(
    target: PipelineState,
    result: AdvanceFailure,
  ): string {
    if (result.code === 'ILLEGAL_TRANSITION') {
      return [
        `illegal transition: ${result.message}`,
        `current state: ${result.current}`,
        `legalNext: ${legalNext(result.current).join(', ') || '(terminal)'}`,
      ].join('\n');
    }
    // GATE_BLOCKED — list the blocking gates with their reasons so the
    // caller knows exactly what to fix, or which override to record.
    const gates = GATE_BY_TARGET[target] ?? [];
    const outcomes = evaluateGates(gates, this.load().context);
    const lines = outcomes
      .map((o, i) => (o.passed ? null : `  ${gates[i]}: ${o.reason ?? 'failed'}`))
      .filter((l): l is string => l !== null);
    return [
      `gate blocked: ${result.message}`,
      `current state: ${result.current}`,
      'blocking gate(s):',
      ...lines,
    ].join('\n');
  }

  recordDesignApproval(by: string): Pipeline {
    const pipeline = this.load();
    pipeline.recordDesignApproval(by);
    pipeline.save(this.sessionPath);
    return pipeline;
  }

  bindSpecs(ids: string[], by?: string): Pipeline {
    const pipeline = this.load();
    pipeline.bindSpecs(ids, by);
    pipeline.save(this.sessionPath);
    return pipeline;
  }

  setPlan(tasks: TaskBinding[], by?: string): Pipeline {
    const pipeline = this.load();
    pipeline.setPlan(tasks, by);
    pipeline.save(this.sessionPath);
    return pipeline;
  }

  recordReviewDone(by: string): Pipeline {
    const pipeline = this.load();
    pipeline.recordReviewDone(by);
    pipeline.save(this.sessionPath);
    return pipeline;
  }

  /** Record a human override (docs/specs/06 §6.4). Semantic validation —
   *  known gate, overridable gate, non-empty by/reason — runs BEFORE any
   *  session write, and the messages mirror the CLI's exit-2 texts so both
   *  surfaces report identically. */
  recordOverride(gate: GateId, by: string, reason: string, at?: string): Pipeline {
    if (!Object.hasOwn(GATES, gate)) {
      throw new Error(
        `unknown or missing gate: ${gate} — expected one of ${Object.keys(GATES).join(', ')}`,
      );
    }
    if (!(OVERRIDABLE_GATES as readonly string[]).includes(gate)) {
      throw new Error(
        `gate "${gate}" is not overridable — only ${(OVERRIDABLE_GATES as readonly string[]).join(', ')} accept human overrides (docs/specs/06 §6.4); fix the failing check instead`,
      );
    }
    if (
      typeof by !== 'string' ||
      by.trim().length === 0 ||
      typeof reason !== 'string' ||
      reason.trim().length === 0
    ) {
      throw new Error('recordOverride requires non-empty by and reason');
    }
    const pipeline = this.load();
    pipeline.addOverride({ gate, by, reason, at: at ?? new Date().toISOString() });
    pipeline.save(this.sessionPath);
    return pipeline;
  }

  /** Fold a verification report into the ctx flags the gates consume
   *  (tests/citations/drift → testsPassed/citationsPassed/driftPassed). */
  recordVerification(report: VerificationReport): Pipeline {
    const pipeline = this.load();
    pipeline.recordVerification(report);
    pipeline.save(this.sessionPath);
    return pipeline;
  }
}