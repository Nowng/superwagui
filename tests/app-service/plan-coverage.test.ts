// v1.1 WS4/T11: PlanCoverage — plan↔spec traceability shared by both
// surfaces (spec v1-1.ws4.plan-coverage / v1-1.ws4.coverage-loud-failure).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpecStore, type SpecNode } from '@superwagui/spec-core';
import { NoPlanError, PlanCoverage } from '@superwagui/app-service';
import type { TaskBinding } from '@superwagui/core';
import { describe, expect, it } from 'vitest';

function specNode(id: string, status: SpecNode['status'], title = `the ${id} requirement`): SpecNode {
  return {
    id,
    type: 'requirement',
    ears: null,
    status,
    nature: 'technical',
    origin: 'explicit',
    confidence: 0.9,
    title,
    sources: [],
    edges: [],
    review: [],
  };
}

function task(task_id: string, spec_ids: string[]): TaskBinding {
  return { task_id, title: task_id.toUpperCase(), files: [], spec_ids, verification: 'pnpm test' };
}

function withStore(fn: (store: SpecStore) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'spwg-plan-cov-'));
  const store = SpecStore.open(dir, { create: true });
  try {
    fn(store);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('PlanCoverage (v1-1.ws4)', () => {
  it('fails loudly with NoPlanError when no plan is recorded', () => {
    withStore((store) => {
      store.upsert(specNode('req.a', 'generated'), { by: 'test' });
      const cov = new PlanCoverage({ tasks: [], store });
      expect(() => cov.coverage()).toThrow(NoPlanError);
      expect(() => cov.coverage()).toThrow('no plan recorded — run `spwg record plan` first');
    });
  });

  it('groups unbound specs by status and excludes deleted/superseded ones', () => {
    withStore((store) => {
      // Note: no 'confirmed' fixtures — the store rejects confirmed nodes
      // without verified sources, and PlanCoverage is status-agnostic apart
      // from the terminal-status exclusion.
      store.upsert(specNode('req.gen', 'generated'), { by: 'test' });
      store.upsert(specNode('req.rev', 'under_review'), { by: 'test' });
      store.upsert(specNode('req.bound', 'under_review'), { by: 'test' });
      store.upsert(specNode('req.del', 'deleted'), { by: 'test' });
      store.upsert(specNode('req.sup', 'superseded'), { by: 'test' });
      const cov = new PlanCoverage({ tasks: [task('t1', ['req.bound'])], store });
      const report = cov.coverage();
      // bound spec is excluded from its group; deleted/superseded are excluded entirely.
      expect(Object.keys(report.unboundByStatus)).toEqual(['generated', 'under_review']);
      expect(report.unboundByStatus['generated']?.map((u) => u.id)).toEqual(['req.gen']);
      expect(report.unboundByStatus['under_review']?.map((u) => u.id)).toEqual(['req.rev']);
      expect(report.unboundByStatus['confirmed']).toBeUndefined();
      expect(report.unboundByStatus['deleted']).toBeUndefined();
      expect(report.unboundByStatus['superseded']).toBeUndefined();
    });
  });

  it('reports plan-referenced spec ids absent from the store as orphaned', () => {
    withStore((store) => {
      store.upsert(specNode('req.a', 'generated'), { by: 'test' });
      const cov = new PlanCoverage({
        tasks: [task('t2', ['req.a', 'req.ghost']), task('t1', ['req.ghost', 'req.missing'])],
        store,
      });
      const report = cov.coverage();
      // Sorted by id; referencedBy lists every task referencing it, sorted by task_id.
      expect(report.orphaned).toEqual([
        { id: 'req.ghost', referencedBy: ['t1', 't2'] },
        { id: 'req.missing', referencedBy: ['t1'] },
      ]);
    });
  });

  it('returns empty unbound/orphaned when every plan id resolves', () => {
    withStore((store) => {
      store.upsert(specNode('req.a', 'generated'), { by: 'test' });
      const cov = new PlanCoverage({ tasks: [task('t1', ['req.a'])], store });
      const report = cov.coverage();
      expect(report.unboundByStatus).toEqual({});
      expect(report.orphaned).toEqual([]);
    });
  });

  it('reports totals', () => {
    withStore((store) => {
      store.upsert(specNode('req.a', 'generated'), { by: 'test' });
      store.upsert(specNode('req.b', 'generated'), { by: 'test' });
      const cov = new PlanCoverage({ tasks: [task('t1', ['req.b', 'req.ghost'])], store });
      const report = cov.coverage();
      expect(report.totals).toEqual({ specs: 2, planTasks: 1, unbound: 1, orphaned: 1 });
    });
  });
});