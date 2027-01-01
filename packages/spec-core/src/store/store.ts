import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
  Edge,
  Nature,
  Origin,
  ReviewEvent,
  SpecNode,
  SpecType,
  Status,
} from "../models/index.js";
import { parseSpecNode } from "../models/index.js";
import { allSourcesVerified, verifySpecSources } from "../verify/sources.js";
import { appendEvent } from "./events.js";
import { SpecIndex } from "./index-db.js";
import { markdownToSpec, specToMarkdown, type SpecFile } from "./markdown.js";
import { canTransition } from "./state-machine.js";

export type SpecStoreErrorCode = "not_found" | "invalid" | "transition_rejected";

export class SpecStoreError extends Error {
  constructor(
    message: string,
    public readonly code: SpecStoreErrorCode,
  ) {
    super(message);
    this.name = "SpecStoreError";
  }
}

/**
 * A spec file that failed to parse during load (B2 skip-and-warn). Instead of
 * one malformed file making the whole store unreadable, the loader skips it,
 * records a warning here, and keeps loading the rest. Surfaces carry these to
 * the user and gate pipeline advancement until they are repaired.
 */
export type LoadWarning = { path: string; reason: string };

/**
 * State of the derived SQLite index for a store (WS2). "loaded" means a fresh
 * index.db is in use for query/search filtering; "fallback" means query/search
 * scan the spec files instead (no native module, or a stale/absent index).
 */
export type IndexStatus = { state: "loaded" } | { state: "fallback"; reason: string };

export type SpecQueryFilter = {
  status?: Status[];
  type?: SpecType[];
  nature?: Nature[];
  missingEvidence?: boolean;
};

export type UpsertOptions = { body?: string; by?: string; note?: string };

/** How a store instance resolved its sourceRoot (W-2). */
export type SourceRootOrigin = "explicit" | "persisted" | "root";

/** The spec content directory for a project root (v1.2 WS3): `<projectRoot>/.superwagui/specs/`. */
export function specsDirFor(projectRoot: string): string {
  return join(projectRoot, ".superwagui", "specs");
}

export const TYPE_DIRS: Record<SpecType, string> = {
  requirement: "requirements",
  constraint: "requirements",
  "design-decision": "design",
  "impl-note": "impl",
  "test-case": "tests",
};

const ALL_STATUS: Status[] = ["generated", "under_review", "confirmed", "superseded", "deleted", "unknown"];
const ALL_TYPES: SpecType[] = ["requirement", "design-decision", "impl-note", "test-case", "constraint"];

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * Read the persisted sourceRoot from specs/_meta/store.json (W-2). Returns null
 * when no record exists; throws (loudly) when the file exists but is unreadable
 * or malformed — a silent fallback to root would resurrect the old footgun.
 */
function readPersistedSourceRoot(metaPath: string): string | null {
  if (!existsSync(metaPath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(metaPath, "utf8"));
  } catch (error) {
    throw new SpecStoreError(`cannot parse ${metaPath}: ${(error as Error).message}`, "invalid");
  }
  const value = (parsed as { sourceRoot?: unknown } | null)?.sourceRoot;
  if (typeof value !== "string" || value.length === 0) {
    throw new SpecStoreError(`${metaPath} has no valid "sourceRoot" string field`, "invalid");
  }
  return value;
}

function writePersistedSourceRoot(metaPath: string, sourceRoot: string): void {
  writeFileSync(metaPath, `${JSON.stringify({ sourceRoot }, null, 2)}\n`, "utf8");
}

type Entry = { path: string; node: SpecNode; body: string };

/**
 * File-backed spec store (spec §6.4). Markdown files are the truth;
 * the SQLite index and the event log are derived and rebuildable.
 * All writes go through this facade so validation and gating cannot be bypassed.
 */
export class SpecStore {
  private index: SpecIndex | null = null;
  private indexStatus: IndexStatus | null = null;
  private entries = new Map<string, Entry>();
  private loaded = false;
  private warnings: LoadWarning[] = [];

  private constructor(
    public readonly root: string,
    public readonly sourceRoot: string,
    public readonly specsDir: string,
    private readonly eventLogPath: string,
    private readonly indexPath: string,
    private readonly graphPath: string,
    public readonly sourceRootOrigin: SourceRootOrigin = "root",
  ) {}

  /**
   * Open the store at `projectRoot` — the project directory, i.e. the
   * directory containing `.superwagui/` (v1.2 WS3). Spec files live in
   * `<projectRoot>/.superwagui/specs/`; every surface passes the project
   * root, so this one convention is enforced in exactly one place.
   */
  static open(projectRoot: string, opts: { sourceRoot?: string; create?: boolean } = {}): SpecStore {
    const specsDir = specsDirFor(projectRoot);
    if (!existsSync(specsDir) && !opts.create) {
      throw new SpecStoreError(
        `not a store: ${projectRoot} has no .superwagui/specs/ — pass the project root (the directory containing .superwagui/), or create: true`,
        "invalid",
      );
    }
    for (const dir of ["requirements", "design", "impl", "tests", "_meta"]) {
      mkdirSync(join(specsDir, dir), { recursive: true });
    }
    const eventLogPath = join(specsDir, "_meta", "events.jsonl");
    const metaPath = join(specsDir, "_meta", "store.json");
    const persisted = readPersistedSourceRoot(metaPath);
    let sourceRoot: string;
    let origin: SourceRootOrigin;
    if (opts.sourceRoot !== undefined) {
      sourceRoot = resolve(opts.sourceRoot);
      origin = "explicit";
      if (persisted !== sourceRoot) {
        writePersistedSourceRoot(metaPath, sourceRoot);
        appendEvent(eventLogPath, {
          at: new Date().toISOString(),
          specId: "(store)",
          action: "source_root_set",
          by: "open",
          note: persisted === null ? `sourceRoot -> ${sourceRoot}` : `sourceRoot ${persisted} -> ${sourceRoot}`,
        });
      }
    } else if (persisted !== null) {
      if (!existsSync(persisted)) {
        throw new SpecStoreError(
          `persisted sourceRoot does not exist: ${persisted} — restore that path, or pass an explicit sourceRoot to re-point the store`,
          "invalid",
        );
      }
      sourceRoot = persisted;
      origin = "persisted";
    } else {
      sourceRoot = projectRoot;
      origin = "root";
    }
    const store = new SpecStore(
      projectRoot,
      sourceRoot,
      specsDir,
      eventLogPath,
      join(specsDir, "_meta", "index.db"),
      join(specsDir, "_graph", "graph.json"),
      origin,
    );
    store.wireIndexIfPresent();
    return store;
  }

  /** Markdown path for a node, derived from its type (spec §6.4). */
  specPath(node: Pick<SpecNode, "id" | "type">): string {
    return join(this.specsDir, TYPE_DIRS[node.type], `${node.id}.md`);
  }

  /**
   * Spec files skipped during the last load because they were malformed
   * (B2 skip-and-warn). Empty when the store is clean. Read this after any
   * operation to decide whether to surface warnings / gate advancement.
   */
  get loadWarnings(): readonly LoadWarning[] {
    this.ensureLoaded();
    return this.warnings;
  }

  /**
   * State of the derived index (WS2): "loaded" when a fresh index.db is in use,
   * "fallback" (with reason) when query/search scan the files instead. Null
   * before the store has opened or after it is closed.
   */
  get indexState(): IndexStatus | null {
    return this.indexStatus;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    // Dedupe: TYPE_DIRS maps several spec types onto the same directory
    // (requirement + constraint -> "requirements"), so Object.values yields
    // repeats. Scan each directory exactly once (idempotent for entries, but
    // a duplicate scan would double-push load warnings).
    for (const dir of new Set(Object.values(TYPE_DIRS))) {
      const abs = join(this.specsDir, dir);
      if (!existsSync(abs)) continue;
      for (const name of readdirSync(abs)) {
        if (!name.endsWith(".md")) continue;
        const path = join(abs, name);
        let file: SpecFile;
        try {
          file = markdownToSpec(readFileSync(path, "utf-8"));
        } catch (error) {
          // B2 skip-and-warn: one malformed file must not make the whole store
          // unreadable. Skip it, record a warning, and keep loading the rest.
          this.warnings.push({ path, reason: (error as Error).message });
          continue;
        }
        this.entries.set(file.node.id, { path, node: file.node, body: file.body });
      }
    }
  }

  /**
   * Drop the in-memory load and re-read every spec file from disk (B2). Used
   * after `repair --fix` mutates spec files so a cached store sees the fixes
   * and its {@link loadWarnings} are recomputed.
   */
  reload(): void {
    this.close();
    this.loaded = false;
    this.entries.clear();
    this.warnings.length = 0;
    this.ensureLoaded();
  }

  /**
   * Reuse a persisted index.db if one exists and the native module loads (WS2).
   * Never creates a fresh index here — an empty index would shadow real specs.
   * The index is built by {@link rebuildIndex} (repair --fix) and kept in sync by
   * persist(). A stale index (older than the newest spec file) is NOT reused:
   * query filters read status/type from the db, so a stale index would return
   * wrong results; we fall back to the file scan and report why.
   */
  private wireIndexIfPresent(): void {
    if (!existsSync(this.indexPath)) {
      this.indexStatus = { state: "fallback", reason: "no index.db (run repair --fix to build)" };
      return;
    }
    try {
      const indexMtime = statSync(this.indexPath).mtimeMs;
      if (this.newestSpecFileMtime() > indexMtime) {
        this.indexStatus = {
          state: "fallback",
          reason: "index.db stale (spec files newer) — repair --fix to refresh",
        };
        return;
      }
      // WS2 lazy-load: the index must carry ears + review_json to reconstruct a
      // full SpecNode. An index.db written before those columns existed cannot
      // serve nodes losslessly — fall back to the file scan until repair --fix
      // rebuilds it with the current schema.
      if (!SpecIndex.hasCurrentSchema(this.indexPath)) {
        this.indexStatus = {
          state: "fallback",
          reason: "index.db schema outdated (missing ears/review) — repair --fix to rebuild",
        };
        return;
      }
      this.index = SpecIndex.open(this.indexPath);
      this.indexStatus = { state: "loaded" };
    } catch {
      // node:sqlite unavailable (e.g. Node < 22.5 or --no-experimental-sqlite): fall back to the file scan.
      this.index = null;
      this.indexStatus = { state: "fallback", reason: "native module not loadable" };
    }
  }

  /** Newest mtime among spec files (stat-only, no content parse) — WS2 freshness guard. */
  private newestSpecFileMtime(): number {
    let max = 0;
    for (const dir of new Set(Object.values(TYPE_DIRS))) {
      const abs = join(this.specsDir, dir);
      if (!existsSync(abs)) continue;
      for (const name of readdirSync(abs)) {
        if (!name.endsWith(".md")) continue;
        try {
          const m = statSync(join(abs, name)).mtimeMs;
          if (m > max) max = m;
        } catch {
          /* unreadable file: ignore for freshness purposes */
        }
      }
    }
    return max;
  }

  private persist(file: SpecFile, event: { action: string; by: string; note?: string; from?: Status; to?: Status }): void {
    const path = this.specPath(file.node);
    const text = specToMarkdown(file);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, text, "utf-8");
    renameSync(tmp, path);
    appendEvent(this.eventLogPath, {
      at: new Date().toISOString(),
      specId: file.node.id,
      action: event.action,
      by: event.by,
      ...(event.note !== undefined ? { note: event.note } : {}),
      ...(event.from !== undefined ? { from: event.from } : {}),
      ...(event.to !== undefined ? { to: event.to } : {}),
    });
    if (this.index) this.index.upsert(file.node, path, file.body);
  }

  private verificationCtx(node: SpecNode): { sourceCount: number; allSourcesVerified: boolean } {
    const checks = verifySpecSources(node.sources, this.sourceRoot);
    return { sourceCount: node.sources.length, allSourcesVerified: allSourcesVerified(checks) };
  }

  /** Create or update a spec node. Idempotent: same id never duplicates. */
  upsert(node: SpecNode, opts: UpsertOptions = {}): { created: boolean } {
    this.ensureLoaded();
    const parsed = (() => {
      try {
        return parseSpecNode(node);
      } catch (error) {
        throw new SpecStoreError(`invalid spec node: ${(error as Error).message}`, "invalid");
      }
    })();
    for (const edge of parsed.edges) {
      if (edge.to !== parsed.id && !this.entries.has(edge.to)) {
        throw new SpecStoreError(`unknown edge target: ${edge.to}`, "invalid");
      }
    }
    const existing = this.entries.get(parsed.id);
    const created = existing === undefined;
    if (!created && existing.node.status !== parsed.status) {
      const ctx = {
        ...this.verificationCtx(parsed),
        edges: parsed.edges,
        review: [...existing.node.review, { at: today(), by: opts.by ?? "agent", action: "transition" as const }],
      };
      const gate = canTransition(existing.node.status, parsed.status, ctx);
      if (!gate.ok) {
        throw new SpecStoreError(
          `transition rejected: ${gate.reason} (${existing.node.status} -> ${parsed.status})`,
          "transition_rejected",
        );
      }
    }
    if (parsed.status === "confirmed") {
      const { sourceCount, allSourcesVerified } = this.verificationCtx(parsed);
      if (sourceCount === 0 || !allSourcesVerified) {
        throw new SpecStoreError(
          `transition rejected: ${sourceCount === 0 ? "no_sources" : "unverified_sources"}`,
          "transition_rejected",
        );
      }
    }
    // Review history is store-owned: on update the incoming node's review
    // array is ignored (spec upsert.review-store-owned); on create the
    // incoming array is the initial history (seed/import flows).
    const review: ReviewEvent[] = [
      ...(created ? parsed.review : existing.node.review),
      {
        at: today(),
        by: opts.by ?? "agent",
        action: created ? "create" : existing.node.status !== parsed.status ? "transition" : "edit",
        ...(opts.note !== undefined ? { note: opts.note } : {}),
      },
    ];
    const file: SpecFile = { node: { ...parsed, review }, body: opts.body ?? existing?.body ?? "" };
    this.entries.set(parsed.id, { path: this.specPath(file.node), node: file.node, body: file.body });
    this.persist(file, {
      action: created ? "create" : existing.node.status !== parsed.status ? "transition" : "update",
      by: opts.by ?? "agent",
      ...(opts.note !== undefined ? { note: opts.note } : {}),
      ...(created ? {} : { from: existing.node.status, to: parsed.status }),
    });
    return { created };
  }

  /** Explicit lifecycle transition; gated by the state machine and source verification. */
  transition(id: string, to: Status, opts: { by?: string; note?: string } = {}): SpecNode {
    this.ensureLoaded();
    const entry = this.entries.get(id);
    if (!entry) throw new SpecStoreError(`unknown spec: ${id}`, "not_found");
    const from = entry.node.status;
    const pending: ReviewEvent = {
      at: today(),
      by: opts.by ?? "agent",
      action: "transition",
      ...(opts.note !== undefined ? { note: opts.note } : {}),
    };
    const gate = canTransition(from, to, {
      ...this.verificationCtx(entry.node),
      edges: entry.node.edges,
      review: [...entry.node.review, pending],
    });
    if (!gate.ok) {
      throw new SpecStoreError(`transition rejected: ${gate.reason} (${from} -> ${to})`, "transition_rejected");
    }
    const node: SpecNode = { ...entry.node, status: to, review: [...entry.node.review, pending] };
    this.entries.set(id, { ...entry, node });
    this.persist({ node, body: entry.body }, { action: "transition", by: opts.by ?? "agent", from, to, ...(opts.note !== undefined ? { note: opts.note } : {}) });
    return node;
  }

  /** Add a typed edge; the target must exist. Duplicate links are ignored. */
  link(id: string, edge: Edge): SpecNode {
    this.ensureLoaded();
    const entry = this.entries.get(id);
    if (!entry) throw new SpecStoreError(`unknown spec: ${id}`, "not_found");
    if (!this.entries.has(edge.to)) {
      throw new SpecStoreError(`unknown edge target: ${edge.to}`, "invalid");
    }
    const edges = entry.node.edges.some((e) => e.type === edge.type && e.to === edge.to)
      ? entry.node.edges
      : [...entry.node.edges, edge];
    const node = { ...entry.node, edges };
    this.entries.set(id, { ...entry, node });
    this.persist({ node, body: entry.body }, { action: "link", by: "agent" });
    return node;
  }

  /** Remove a typed edge (no-op when absent). */
  unlink(id: string, edge: Edge): SpecNode {
    this.ensureLoaded();
    const entry = this.entries.get(id);
    if (!entry) throw new SpecStoreError(`unknown spec: ${id}`, "not_found");
    const edges = entry.node.edges.filter((e) => !(e.type === edge.type && e.to === edge.to));
    const node = { ...entry.node, edges };
    this.entries.set(id, { ...entry, node });
    this.persist({ node, body: entry.body }, { action: "unlink", by: "agent" });
    return node;
  }

  /** Append a free-form review event. */
  note(id: string, entry: { by?: string; note: string; action?: ReviewEvent["action"] }): SpecNode {
    this.ensureLoaded();
    const current = this.entries.get(id);
    if (!current) throw new SpecStoreError(`unknown spec: ${id}`, "not_found");
    const review: ReviewEvent = {
      at: today(),
      by: entry.by ?? "agent",
      action: entry.action ?? "note",
      note: entry.note,
    };
    const node = { ...current.node, review: [...current.node.review, review] };
    this.entries.set(id, { ...current, node });
    this.persist({ node, body: current.body }, { action: "note", by: review.by, note: entry.note });
    return node;
  }

  /** All spec files on disk, sorted by id. */
  list(): SpecFile[] {
    this.ensureLoaded();
    return [...this.entries.values()]
      .map(({ path, node, body }) => ({ path, node, body }))
      .sort((a, b) => a.node.id.localeCompare(b.node.id))
      .map(({ node, body }) => ({ node, body }));
  }

  get(id: string): SpecNode | null {
    // WS2 lazy-load: serve from the index when it is wired, without parsing every
    // spec file into memory.
    if (this.index && existsSync(this.indexPath)) {
      return this.index.nodeById(id);
    }
    this.ensureLoaded();
    return this.entries.get(id)?.node ?? null;
  }

  /** Query by filter; uses the index when present, else an in-memory scan. */
  query(filter: SpecQueryFilter = {}): SpecNode[] {
    // WS2 lazy-load: reconstruct matching nodes straight from the index — no
    // .md parse, no in-memory entry map. queryNodes already orders by id.
    if (this.index && existsSync(this.indexPath)) {
      return this.index.queryNodes(filter);
    }
    this.ensureLoaded();
    return [...this.entries.values()]
      .filter(({ node }) => {
        if (filter.status && !filter.status.includes(node.status)) return false;
        if (filter.type && !filter.type.includes(node.type)) return false;
        if (filter.nature && !filter.nature.includes(node.nature)) return false;
        if (filter.missingEvidence && node.sources.length !== 0) return false;
        return true;
      })
      .map(({ node }) => node)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Full-text-ish search: index when present, else substring over id/title/body. */
  search(text: string, limit = 50): SpecNode[] {
    // WS2 lazy-load: FTS picks the ids, the index reconstructs the nodes — no
    // .md parse. Same id selection + ordering + slice as the fallback so results
    // are identical across paths.
    if (this.index && existsSync(this.indexPath)) {
      const ids = this.index.searchIds(text, limit);
      return this.index
        .nodesByIds(ids)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit);
    }
    this.ensureLoaded();
    const needle = text.toLowerCase();
    return [...this.entries.values()]
      .filter(({ node, body }) => `${node.id}\n${node.title}\n${body}`.toLowerCase().includes(needle))
      .map(({ node }) => node)
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  /** Counts per status/type. `unknown` items are always reported, never filtered. */
  counts(): { total: number; byStatus: Record<Status, number>; byType: Record<SpecType, number>; unknownCount: number } {
    this.ensureLoaded();
    const byStatus = Object.fromEntries(ALL_STATUS.map((s) => [s, 0])) as Record<Status, number>;
    const byType = Object.fromEntries(ALL_TYPES.map((t) => [t, 0])) as Record<SpecType, number>;
    for (const { node } of this.entries.values()) {
      byStatus[node.status] += 1;
      byType[node.type] += 1;
    }
    return { total: this.entries.size, byStatus, byType, unknownCount: byStatus.unknown };
  }

  /** Rebuild the derived index and graph export from the files. */
  rebuildIndex(): void {
    this.ensureLoaded();
    this.index?.close();
    this.index = SpecIndex.open(this.indexPath);
    this.indexStatus = { state: "loaded" };
    this.index.rebuild([...this.entries.values()].map(({ path, node, body }) => ({ path, file: { node, body } })));
    mkdirSync(dirname(this.graphPath), { recursive: true });
    writeFileSync(
      this.graphPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          nodes: [...this.entries.values()].map(({ node }) => ({
            id: node.id,
            type: node.type,
            status: node.status,
            edges: node.edges,
          })),
        },
        null,
        2,
      ),
      "utf-8",
    );
  }

  close(): void {
    this.index?.close();
    this.index = null;
    this.indexStatus = null;
  }
}