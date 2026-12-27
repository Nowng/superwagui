// v1.1 WS1/T4: PipelineService owns session read/write, advance, record,
// override, and status/legalNext computation (spec v1-1.ws1.pipeline-service).
// Both the CLI and MCP surfaces call into it; the semantics must match the
// Pipeline-class behavior the CLI has always relied on.
import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PipelineService, SessionCorruptError } from '@superwagui/app-service';
import type { GateId, TaskBinding } from '@superwagui/core';

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'spwg-pipsvc-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeSession(dir: string, data: unknown): string {
  mkdirSync(join(dir, '.superwagui'), { recursive: true });
  const path = join(dir, '.superwagui', 'session.json');
  writeFileSync(path, JSON.stringify(data), 'utf8');
  return path;
}

describe('PipelineService session resolution', () => {
  it('resolves <root>/.superwagui/session.json', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      expect(svc.sessionPath).toBe(join(dir, '.superwagui', 'session.json'));
    });
  });

  it('defaults the root to the current working directory', () => {
    const svc = new PipelineService();
    expect(svc.sessionPath).toBe(join(process.cwd(), '.superwagui', 'session.json'));
  });
});

describe('PipelineService.load', () => {
  it('returns a fresh IDLE pipeline when no session file exists (and does not create one)', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      const p = svc.load();
      expect(p.state).toBe('IDLE');
      expect(p.legalNext).toEqual(['CLARIFYING']);
      expect(existsSync(svc.sessionPath)).toBe(false);
    });
  });

  it('restores state and context from an existing session file', () => {
    withTempDir((dir) => {
      writeSession(dir, { state: 'PLANNING', ctx: { designApproved: true, specIds: ['s1'] } });
      const svc = new PipelineService(dir);
      const p = svc.load();
      expect(p.state).toBe('PLANNING');
      expect(p.context.designApproved).toBe(true);
      expect(p.context.specIds).toEqual(['s1']);
    });
  });

  it('throws SessionCorruptError on invalid JSON, an unknown state, or a missing state', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      const bad = join(dir, '.superwagui', 'session.json');
      mkdirSync(join(dir, '.superwagui'), { recursive: true });

      writeFileSync(bad, '{not json', 'utf8');
      expect(() => svc.load()).toThrow(SessionCorruptError);

      writeSession(dir, { state: 'TELEPORTING', ctx: {} });
      let err: unknown;
      try {
        svc.load();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SessionCorruptError);
      expect((err as SessionCorruptError).path).toBe(bad);
      // The message must stay the raw loader message so CLI output is unchanged.
      expect((err as Error).message).toContain('TELEPORTING');

      writeSession(dir, { ctx: {} });
      expect(() => svc.load()).toThrow(SessionCorruptError);
    });
  });

  it('strips the legacy fastPaths field (v1.1 WS0 tolerance)', () => {
    withTempDir((dir) => {
      writeSession(dir, {
        state: 'IMPLEMENTING',
        ctx: { fastPaths: [{ at: 'x', by: 'y', reason: 'z', scope: null }] },
      });
      const svc = new PipelineService(dir);
      const p = svc.load();
      expect((p.context as unknown as Record<string, unknown>).fastPaths).toBeUndefined();
    });
  });
});

describe('PipelineService.status', () => {
  it('reports IDLE with legalNext and no blocked gates', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      expect(svc.status()).toEqual({ state: 'IDLE', legalNext: ['CLARIFYING'], blocked: [] });
    });
  });

  it('reports blocked gates with reasons for legal-next targets', () => {
    withTempDir((dir) => {
      // PLANNING → READY_TO_IMPLEMENT requires plan_has_spec_ids; an empty plan fails.
      writeSession(dir, { state: 'PLANNING', ctx: { tasks: [] } });
      const svc = new PipelineService(dir);
      const st = svc.status();
      expect(st.state).toBe('PLANNING');
      expect(st.legalNext).toEqual(['READY_TO_IMPLEMENT']);
      expect(st.blocked).toHaveLength(1);
      expect(st.blocked[0].to).toBe('READY_TO_IMPLEMENT');
      expect(st.blocked[0].gates[0].id).toBe('plan_has_spec_ids');
      expect(st.blocked[0].gates[0].reason).toBeTruthy();
    });
  });

  it('is read-only — status never writes a session file', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      svc.status();
      expect(existsSync(svc.sessionPath)).toBe(false);
    });
  });
});

describe('PipelineService.advance', () => {
  it('persists a successful transition', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      const { result } = svc.advance('CLARIFYING');
      expect(result.ok).toBe(true);
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { state: string };
      expect(re.state).toBe('CLARIFYING');
    });
  });

  it('returns ILLEGAL_TRANSITION without writing a session file', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      const { result } = svc.advance('DONE');
      expect(result).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' });
      expect(existsSync(svc.sessionPath)).toBe(false);
    });
  });

  it('returns GATE_BLOCKED without changing the persisted state', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      svc.advance('CLARIFYING');
      svc.advance('DESIGN_REVIEW');
      // Entering SPEC_BINDING requires has_approved_design — not yet recorded.
      const { result, pipeline } = svc.advance('SPEC_BINDING');
      expect(result).toMatchObject({ ok: false, code: 'GATE_BLOCKED' });
      expect(pipeline.state).toBe('DESIGN_REVIEW');
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { state: string };
      expect(re.state).toBe('DESIGN_REVIEW');
    });
  });

  it('passes the gate once the decision is recorded', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      svc.advance('CLARIFYING');
      svc.advance('DESIGN_REVIEW');
      svc.recordDesignApproval('alice');
      const { result } = svc.advance('SPEC_BINDING');
      expect(result).toMatchObject({ ok: true, from: 'DESIGN_REVIEW', to: 'SPEC_BINDING' });
    });
  });
});

describe('PipelineService record mutators', () => {
  it('recordDesignApproval requires a non-empty by and persists', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      expect(() => svc.recordDesignApproval('  ')).toThrow(/by/);
      expect(existsSync(svc.sessionPath)).toBe(false); // failed call wrote nothing
      svc.recordDesignApproval('alice');
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { ctx: Record<string, unknown> };
      expect(re.ctx.designApproved).toBe(true);
    });
  });

  it('bindSpecs rejects empty id lists and persists ids', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      expect(() => svc.bindSpecs([])).toThrow();
      svc.bindSpecs(['s1', 's2'], 'bob');
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { ctx: Record<string, unknown> };
      expect(re.ctx.specIds).toEqual(['s1', 's2']);
    });
  });

  it('setPlan copies tasks defensively and persists', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      const tasks: TaskBinding[] = [{ task_id: 't1', title: 'T1', files: [], spec_ids: ['s1'], verification: 'pnpm test' }];
      svc.setPlan(tasks, 'bob');
      tasks.push({ task_id: 't2', title: 'T2', files: [], spec_ids: ['s2'], verification: 'pnpm test' });
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { ctx: Record<string, unknown> };
      expect(re.ctx.tasks).toHaveLength(1);
    });
  });

  it('recordReviewDone requires by and persists reviewDone', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      expect(() => svc.recordReviewDone('')).toThrow();
      svc.recordReviewDone('carol');
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { ctx: Record<string, unknown> };
      expect(re.ctx.reviewDone).toBe(true);
    });
  });

  it('recordOverride appends an attributable override record', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      svc.recordOverride('citations_ok', 'dave', 'accepted risk', '2026-01-01T00:00:00.000Z');
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as {
        ctx: { overrides: Record<string, unknown>[] };
      };
      expect(re.ctx.overrides).toHaveLength(1);
      expect(re.ctx.overrides[0]).toMatchObject({
        gate: 'citations_ok',
        by: 'dave',
        reason: 'accepted risk',
        at: '2026-01-01T00:00:00.000Z',
      });
    });
  });

  it('recordOverride rejects unknown gates, non-overridable gates, and empty by/reason', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      expect(() => svc.recordOverride('bogus_gate' as GateId, 'a', 'b')).toThrow(/unknown or missing gate/);
      expect(() => svc.recordOverride('tests_pass', 'a', 'b')).toThrow(/not overridable/);
      expect(() => svc.recordOverride('citations_ok', ' ', 'b')).toThrow(/non-empty/);
      expect(() => svc.recordOverride('citations_ok', 'a', ' ')).toThrow(/non-empty/);
      // Validation failures happen before any session write.
      expect(existsSync(svc.sessionPath)).toBe(false);
    });
  });

  it('recordOverride defaults the timestamp when none is given', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      const p = svc.recordOverride('no_blocking_drift', 'erin', 'accepted');
      const [record] = p.context.overrides;
      expect(record.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  it('recordVerification folds check outcomes into the ctx flags', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      svc.recordVerification({
        ok: false,
        checks: [
          { id: 'tests', passed: true, suggestions: [] },
          { id: 'citations', passed: true, suggestions: [] },
          { id: 'drift', passed: false, detail: 'drift: 2 finding(s)', suggestions: [] },
        ],
      });
      const re = JSON.parse(readFileSync(svc.sessionPath, 'utf8')) as { ctx: Record<string, unknown> };
      expect(re.ctx.testsPassed).toBe(true);
      expect(re.ctx.citationsPassed).toBe(true);
      expect(re.ctx.driftPassed).toBe(false);
    });
  });

  it('mutators leave an audit trail on the returned pipeline (audit is per-call, in-memory)', () => {
    withTempDir((dir) => {
      const svc = new PipelineService(dir);
      // Each mutator loads the session fresh, mutates, and saves — the audit
      // trail is not persisted (matching the CLI's long-standing semantics),
      // so every returned pipeline shows only its own call's events.
      const p1 = svc.recordDesignApproval('alice');
      expect(p1.auditLog().map((e) => e.type)).toEqual(['decision']);
      const p2 = svc.recordOverride('citations_ok', 'bob', 'why', '2026-01-01T00:00:00.000Z');
      expect(p2.auditLog().map((e) => e.type)).toEqual(['override']);
      const a = svc.advance('CLARIFYING');
      expect(a.pipeline.auditLog().map((e) => e.type)).toEqual(['advance']);
    });
  });
});