// v1.1 WS4/T11: PlanCoverage — plan↔spec traceability shared by both
// surfaces (spec v1-1.ws4.plan-coverage / v1-1.ws4.coverage-loud-failure).
// Read-only: reports unbound specs (in the store, referenced by no plan
// task) grouped by status — terminal statuses excluded — plus plan-referenced
// spec ids absent from the store. Shells (CLI/MCP) own formatting only.
import type { TaskBinding } from '@superwagui/core';
import type { SpecStore, Status } from '@superwagui/spec-core';

/** Terminal statuses that never need plan binding (design WS4). */
const TERMINAL_STATUSES: readonly Status[] = ['deleted', 'superseded'];

/** Stable grouping order for the report — every non-terminal status. */
const STATUS_ORDER: readonly Status[] = ['generated', 'under_review', 'confirmed', 'unknown'];

/** Thrown when coverage is requested but the session holds no plan (v1-1.ws4.coverage-loud-failure). */
export class NoPlanError extends Error {
  constructor() {
    super('no plan recorded — run `spwg record plan` first');
    this.name = 'NoPlanError';
  }
}

export interface UnboundSpec {
  id: string;
  status: Status;
  title: string;
}

export interface OrphanedRef {
  id: string;
  referencedBy: string[];
}

export interface CoverageReport {
  /** Unbound specs grouped by status; only non-empty groups, stable order. */
  unboundByStatus: Record<string, UnboundSpec[]>;
  /** Plan-referenced spec ids absent from the store, sorted by id. */
  orphaned: OrphanedRef[];
  totals: { specs: number; planTasks: number; unbound: number; orphaned: number };
}

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export class PlanCoverage {
  private readonly tasks: TaskBinding[];
  private readonly store: SpecStore;

  constructor(opts: { tasks: TaskBinding[]; store: SpecStore }) {
    this.tasks = opts.tasks;
    this.store = opts.store;
  }

  coverage(): CoverageReport {
    if (this.tasks.length === 0) throw new NoPlanError();
    const nodes = this.store.list().map((file) => file.node);
    const referenced = new Set<string>();
    for (const task of this.tasks) {
      for (const id of task.spec_ids) referenced.add(id);
    }
    // Unbound: in the store, referenced by no plan task; terminal statuses
    // (deleted/superseded) are excluded entirely.
    const unboundByStatus: Record<string, UnboundSpec[]> = {};
    for (const status of STATUS_ORDER) {
      if (TERMINAL_STATUSES.includes(status)) continue;
      const group = nodes
        .filter((n) => n.status === status && !referenced.has(n.id))
        .map((n) => ({ id: n.id, status: n.status, title: n.title }))
        .sort(byId);
      if (group.length > 0) unboundByStatus[status] = group;
    }
    // Orphaned: referenced by the plan, absent from the store (any status).
    const storeIds = new Set(nodes.map((n) => n.id));
    const orphanedMap = new Map<string, string[]>();
    for (const task of this.tasks) {
      for (const id of task.spec_ids) {
        if (storeIds.has(id)) continue;
        const refs = orphanedMap.get(id) ?? [];
        if (!refs.includes(task.task_id)) refs.push(task.task_id);
        orphanedMap.set(id, refs);
      }
    }
    const orphaned: OrphanedRef[] = [...orphanedMap.entries()]
      .map(([id, referencedBy]) => ({ id, referencedBy: [...referencedBy].sort() }))
      .sort(byId);
    const unbound = Object.values(unboundByStatus).reduce((sum, group) => sum + group.length, 0);
    return {
      unboundByStatus,
      orphaned,
      totals: { specs: nodes.length, planTasks: this.tasks.length, unbound, orphaned: orphaned.length },
    };
  }
}