// v1.1 WS1/T5: SpecService — the shared spec-store + facts + verify-gate
// layer every surface calls into. It owns:
//   - store operations (get/query/search/upsert/bulk/transition/confirm/
//     reject/link/unlink/note/counts) so review semantics live in exactly
//     one place,
//   - W-9 facts resolution (explicit path wins; the default lives under the
//     source root at .superwagui/facts.json; a legacy facts/facts.json alone
//     surfaces a migration hint and is never read or moved — WS0),
//   - the B-3 stale auto-rescan (missing-or-stale facts trigger an
//     incremental rescan unless the sourceRoot does not look like a code
//     repo — then facts come back null and skippedNotCodeRoot is true),
//   - the three verify gates (tests/citations/drift) in the shapes
//     runVerification's VerificationDeps expects.
// Surfaces stay thin: argument parsing, exit codes, and output formatting
// only (spec v1-1.ws1.thin-shells / v1-1.ws1.spec-service).
import { execFileSync } from 'node:child_process';
import {
  SpecStore,
  SpecStoreError,
  LEGAL_TRANSITIONS,
  checkDrift,
  defaultFactsPath,
  factsAreStale,
  factsMigrationHint,
  loadFacts,
  looksLikeCodeRoot,
  scanRepo,
  verifyStoreSpecs,
  type DriftReport,
  type Edge,
  type FactNode,
  type ReviewEvent,
  type ScanResult,
  type SpecFile,
  type SpecNode,
  type SpecQueryFilter,
  type Status,
  type UpsertOptions,
} from '@superwagui/spec-core';

/** Outcome of a W-9 facts resolution (B-3 auto-rescan included). */
export interface FactsResolution {
  /** Path the facts were resolved to (explicit wins; default otherwise). */
  factsPath: string;
  /** The loaded facts — null when the auto-scan was skipped (not a code root). */
  facts: FactNode[] | null;
  /** True when an incremental rescan ran (missing or stale facts). */
  rescanned: boolean;
  /** Migration hint text when only the legacy facts file exists (WS0). */
  migrationHint: string | null;
  /** True when facts were missing/stale but the sourceRoot is not a code repo. */
  skippedNotCodeRoot: boolean;
}

export interface ResolveFactsOptions {
  /** Code root the facts belong to (W-9: resolve against this, not the store dir). */
  sourceRoot: string;
  /** Explicit facts path — wins over the default (W-9). */
  factsPath?: string;
  /** Scan suggestion embedded in the migration hint (default: "swg_scan"). */
  scanSuggestion?: string;
}

/** A verify gate outcome — the shape runVerification's deps expect. */
export interface GateOutcome {
  passed: boolean;
  detail: string;
}

export interface DriftGateResult {
  /** checkDrift report — null when the auto-scan was skipped (not a code root). */
  report: DriftReport | null;
  /** How the facts were resolved (hint / rescan / skip). */
  resolution: FactsResolution;
}

export interface SpecServiceOptions {
  /** Pre-opened store (surfaces keep their own store caches). */
  store?: SpecStore;
  /** Store root to open lazily when no store was provided. */
  root?: string;
  /** sourceRoot override for the lazily opened store (W-2 persistence). */
  sourceRoot?: string;
}

export class SpecService {
  private readonly opts: SpecServiceOptions;
  private storeInstance?: SpecStore;

  constructor(opts: SpecServiceOptions = {}) {
    this.opts = opts;
  }

  /** The store — provided one, or lazily opened from root/sourceRoot. */
  get store(): SpecStore {
    if (!this.storeInstance) {
      if (!this.opts.store) {
        if (!this.opts.root) {
          throw new SpecStoreError('SpecService needs a store, or a root to open', 'invalid');
        }
        this.storeInstance = SpecStore.open(
          this.opts.root,
          this.opts.sourceRoot ? { sourceRoot: this.opts.sourceRoot } : {},
        );
      } else {
        this.storeInstance = this.opts.store;
      }
    }
    return this.storeInstance;
  }

  /** The code root the store's facts and drift checks anchor to. */
  get sourceRoot(): string {
    return this.store.sourceRoot;
  }

  /** Close the store — only one this service opened itself. */
  close(): void {
    if (!this.opts.store && this.storeInstance) this.storeInstance.close();
    this.storeInstance = undefined;
  }

  // ── store operations ──────────────────────────────────────────────

  list(): SpecFile[] {
    return this.store.list();
  }

  nodes(): SpecNode[] {
    return this.store.list().map((file) => file.node);
  }

  get(id: string): SpecNode | null {
    return this.store.get(id);
  }

  query(filter: SpecQueryFilter = {}): SpecNode[] {
    return this.store.query(filter);
  }

  search(text: string, limit?: number): SpecNode[] {
    return this.store.search(text, limit);
  }

  upsert(node: SpecNode, opts: UpsertOptions = {}): { created: boolean } {
    return this.store.upsert(node, opts);
  }

  bulkUpsert(nodes: SpecNode[], opts: UpsertOptions = {}): { created: number; total: number } {
    let created = 0;
    for (const node of nodes) if (this.store.upsert(node, opts).created) created++;
    return { created, total: nodes.length };
  }

  transition(id: string, to: Status, opts: { by?: string; note?: string } = {}): SpecNode {
    return this.store.transition(id, to, opts);
  }

  /** Review-queue convenience: accept a spec (under_review → confirmed). */
  confirm(id: string, opts: { by?: string; note?: string } = {}): SpecNode {
    return this.store.transition(id, 'confirmed', opts);
  }

  /** Review-queue convenience: bounce a spec back to the unknown pool. */
  reject(id: string, opts: { by?: string; note?: string }): SpecNode {
    return this.store.transition(id, 'unknown', opts);
  }

  link(id: string, edge: Edge): SpecNode {
    return this.store.link(id, edge);
  }

  unlink(id: string, edge: Edge): SpecNode {
    return this.store.unlink(id, edge);
  }

  note(id: string, entry: { by?: string; note: string; action?: ReviewEvent['action'] }): SpecNode {
    return this.store.note(id, entry);
  }

  /**
   * v1.6 B1: the shared supersede sequence used by both surfaces (CLI
   * `review supersede`, MCP `swg_review_supersede`). Every precondition is
   * checked BEFORE the first write, so a rejected supersede never leaves an
   * orphaned new spec or a dangling `supersedes` edge behind — the old
   * per-surface code wrote upsert+link before the transition gate could reject
   * a non-confirmed old spec, leaking half the work on failure.
   *
   * The new spec always enters the queue as `under_review` whatever the source
   * file claims — review is a human decision, not file data.
   */
  supersede(
    oldId: string,
    newNode: SpecNode,
    newBody: string,
    opts: { by: string; note?: string },
  ): SpecNode {
    const old = this.store.get(oldId);
    if (!old) throw new SpecStoreError(`spec not found: ${oldId}`, 'not_found');
    const newId = newNode.id;
    if (newId === oldId) throw new SpecStoreError(`${newId} cannot supersede itself`, 'invalid');
    if (this.store.get(newId)) throw new SpecStoreError(`spec already exists: ${newId}`, 'invalid');
    // Fail-fast: only a status that legally allows `superseded` (just
    // `confirmed`) may be retired. Reject before any write. The message
    // mirrors the store's own transition rejection so surfaces format it
    // identically (`supersede rejected: transition rejected: illegal_transition …`).
    if (!LEGAL_TRANSITIONS[old.status].includes('superseded')) {
      throw new SpecStoreError(
        `transition rejected: illegal_transition (${old.status} -> superseded)`,
        'transition_rejected',
      );
    }
    // All preconditions hold — now perform the writes.
    this.store.upsert({ ...newNode, status: 'under_review' }, { body: newBody, by: opts.by });
    this.store.link(oldId, { type: 'supersedes', to: newId });
    return this.store.transition(oldId, 'superseded', {
      by: opts.by,
      note: opts.note ?? `superseded by ${newId}`,
    });
  }

  counts(): ReturnType<SpecStore['counts']> {
    return this.store.counts();
  }

  // ── facts: W-9 resolution + WS0 hint + B-3 stale auto-rescan ──────

  /** W-9: an explicit path wins; the default lives under the source root. */
  resolveFactsPath(sourceRoot: string, explicit?: string): string {
    return explicit ?? defaultFactsPath(sourceRoot);
  }

  /** WS0: hint text when only the legacy facts/facts.json exists (null otherwise). */
  migrationHint(sourceRoot: string, scanSuggestion = 'swg_scan'): string | null {
    return factsMigrationHint(sourceRoot, scanSuggestion);
  }

  /** Scan a code root into its facts file (default path unless outPath given). */
  scan(opts: { sourceRoot: string; outPath?: string; incremental?: boolean }): ScanResult {
    return scanRepo({
      repoRoot: opts.sourceRoot,
      outPath: this.resolveFactsPath(opts.sourceRoot, opts.outPath),
      ...(opts.incremental !== undefined ? { incremental: opts.incremental } : {}),
    });
  }

  /**
   * The canonical facts sequence shared by every surface: resolve the path
   * (W-9), compute the migration hint (WS0), and — when the facts are
   * missing or stale (B-3) — auto-rescan unless the sourceRoot does not
   * look like a code repo (then facts come back null + skippedNotCodeRoot).
   * Surfaces decide what to print when a hint is present: the MCP handlers
   * surface it instead of computing; the CLI warns and continues.
   */
  resolveFacts(opts: ResolveFactsOptions): FactsResolution {
    const factsPath = this.resolveFactsPath(opts.sourceRoot, opts.factsPath);
    const migrationHint = opts.factsPath ? null : this.migrationHint(opts.sourceRoot, opts.scanSuggestion);
    if (factsAreStale(opts.sourceRoot, factsPath)) {
      if (!looksLikeCodeRoot(opts.sourceRoot)) {
        return { factsPath, facts: null, rescanned: false, migrationHint, skippedNotCodeRoot: true };
      }
      scanRepo({ repoRoot: opts.sourceRoot, outPath: factsPath, incremental: true });
      return { factsPath, facts: loadFacts(factsPath).facts, rescanned: true, migrationHint, skippedNotCodeRoot: false };
    }
    return { factsPath, facts: loadFacts(factsPath).facts, rescanned: false, migrationHint, skippedNotCodeRoot: false };
  }

  // ── verify gates (VerificationDeps shapes) ───────────────────────

  testsGate(testCmd: string, cwd: string): GateOutcome {
    try {
      execFileSync(testCmd, { shell: true, stdio: 'pipe', cwd });
      return { passed: true, detail: `test command succeeded: ${testCmd} (cwd ${cwd})` };
    } catch (e) {
      const status = (e as { status?: number }).status;
      return { passed: false, detail: `test command failed (exit ${status ?? 'n/a'}): ${testCmd}` };
    }
  }

  citationsGate(): GateOutcome & { failingIds?: string[] } {
    const { verdicts, passRate } = verifyStoreSpecs(this.nodes(), this.sourceRoot);
    const failing = verdicts.filter((v) => v.status !== 'verified');
    return {
      passed: failing.length === 0 && passRate.total > 0,
      detail: `citations verified ${passRate.passed}/${passRate.total}${
        passRate.total === 0 ? ' (store has no specs)' : ''
      }`,
      failingIds: failing.map((v) => v.specId),
    };
  }

  /**
   * Drift gate: resolves facts (W-9/B-3) then runs checkDrift. The report
   * is null when the auto-scan was skipped (sourceRoot not a code repo) —
   * the surface prints its own not-a-code-root message in that case.
   */
  driftGate(
    opts: { sourceRoot?: string; factsPath?: string; scanSuggestion?: string } = {},
  ): DriftGateResult {
    const sourceRoot = opts.sourceRoot ?? this.sourceRoot;
    const resolution = this.resolveFacts({
      sourceRoot,
      ...(opts.factsPath ? { factsPath: opts.factsPath } : {}),
      ...(opts.scanSuggestion ? { scanSuggestion: opts.scanSuggestion } : {}),
    });
    const report = resolution.facts === null ? null : checkDrift(this.nodes(), resolution.facts, sourceRoot);
    return { report, resolution };
  }
}