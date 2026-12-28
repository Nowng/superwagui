import { createRequire } from "node:module";
import { mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Ears, Edge, EdgeType, Nature, Origin, ReviewEvent, Source, SpecNode, SpecType, Status } from "../models/index.js";
import type { SpecFile } from "./markdown.js";

export type SpecFilter = {
  status?: Status[];
  type?: SpecType[];
  nature?: Nature[];
  origin?: Origin[];
  missingEvidence?: boolean;
};

type RebuildEntry = { path: string; file: SpecFile };

/** A row as stored in the spec table; used to reconstruct a SpecNode (WS2). */
type SpecRow = {
  id: string;
  type: string;
  status: string;
  nature: string;
  origin: string;
  confidence: number;
  title: string;
  sources_json: string;
  ears: string | null;
  review_json: string;
};

const require_ = createRequire(import.meta.url);

/**
 * Lazy-load node:sqlite so this module (and every importer, up to the CLI)
 * stays loadable even when the builtin is unavailable — e.g. a Node build
 * compiled without sqlite, or run with `--no-experimental-sqlite`. node:sqlite
 * is a builtin (Node >= 22.5; superwagui targets >= 22.19), so no native
 * compile or install step is needed. The index is derived and optional; the
 * store falls back to in-memory scans. Fail-fast with a descriptive error on
 * use, consistent with the codebase philosophy.
 */
/** node:sqlite DatabaseSync constructor shape (lazy-loaded; see loadDatabase). */
type SqliteDatabaseCtor = new (path: string, options?: { readOnly?: boolean }) => DatabaseSync;

function loadDatabase(): SqliteDatabaseCtor {
  try {
    return require_("node:sqlite").DatabaseSync as SqliteDatabaseCtor;
  } catch (err) {
    throw new Error(
      "superwagui: node:sqlite is unavailable, so the SQLite spec index is disabled. " +
        "It is a Node.js builtin requiring Node >= 22.5 (superwagui targets >= 22.19). " +
        `(${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

/**
 * Derived SQLite index (spec §6.4). Rebuildable: files are the truth,
 * deleting the db and calling rebuild() restores full query capability.
 */
export class SpecIndex {
  private db: DatabaseSync;
  private closed = false;

  private constructor(db: DatabaseSync) {
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS spec (
        id TEXT PRIMARY KEY,
        file TEXT NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        nature TEXT NOT NULL,
        origin TEXT NOT NULL,
        confidence REAL NOT NULL,
        title TEXT NOT NULL,
        sources_json TEXT NOT NULL,
        ears TEXT,
        review_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS spec_edge (
        id TEXT NOT NULL,
        edge_type TEXT NOT NULL,
        to_id TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS spec_fts USING fts5(id UNINDEXED, title, body);
    `);
    this.migrate();
  }

  static open(dbPath: string): SpecIndex {
    mkdirSync(dirname(dbPath), { recursive: true });
    const database = loadDatabase();
    return new SpecIndex(new database(dbPath));
  }

  /**
   * Add columns introduced after an index.db was first created (WS2 lazy-load:
   * ears + review_json let the index reconstruct a full SpecNode). Idempotent —
   * a current-schema db is a no-op. Existing rows pick up NULL / '[]' defaults,
   * so an outdated db is treated as fallback by the store (see
   * {@link hasCurrentSchema}) until `repair --fix` rebuilds it.
   */
  private migrate(): void {
    const cols = this.db.prepare(`PRAGMA table_info(spec)`).all() as Array<{ name: string }>;
    const have = new Set(cols.map((c) => c.name));
    if (!have.has("ears")) {
      this.db.exec(`ALTER TABLE spec ADD COLUMN ears TEXT`);
    }
    if (!have.has("review_json")) {
      this.db.exec(`ALTER TABLE spec ADD COLUMN review_json TEXT NOT NULL DEFAULT '[]'`);
    }
  }

  /**
   * True when dbPath holds a spec table carrying the current columns (ears +
   * review_json). Lets the store decide whether an existing index.db can
   * reconstruct nodes losslessly; an outdated db falls back to the file scan
   * until `repair --fix` rebuilds it. Opens read-only; any error -> false.
   */
  static hasCurrentSchema(dbPath: string): boolean {
    // node:sqlite auto-creates a missing file (no fileMustExist option), so an
    // existence pre-check keeps "no db yet" from being mistaken for "empty db".
    if (!existsSync(dbPath)) return false;
    let db: DatabaseSync | null = null;
    try {
      const database = loadDatabase();
      db = new database(dbPath, { readOnly: true });
      const cols = db.prepare(`PRAGMA table_info(spec)`).all() as Array<{ name: string }>;
      const have = new Set(cols.map((c) => c.name));
      return have.has("ears") && have.has("review_json");
    } catch {
      return false;
    } finally {
      db?.close();
    }
  }

  /** Replace all rows from the given files inside one transaction. */
  rebuild(entries: RebuildEntry[]): void {
    this.db.exec("BEGIN");
    try {
      this.db.exec("DELETE FROM spec; DELETE FROM spec_edge; DELETE FROM spec_fts;");
      for (const entry of entries) {
        this.insert(entry.file.node, entry.path, entry.file.body);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  upsert(node: SpecNode, path: string, body = ""): void {
    this.db.exec("BEGIN");
    try {
      this.deleteRows(node.id);
      this.insert(node, path, body);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  remove(id: string): void {
    this.deleteRows(id);
  }

  private deleteRows(id: string): void {
    // db.exec() takes no parameters; each statement needs its own prepared run.
    this.db.prepare("DELETE FROM spec WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM spec_edge WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM spec_fts WHERE id = ?").run(id);
  }

  /** WHERE clause + params shared by {@link idsByFilter} and {@link queryNodes}. */
  private buildFilterWhere(filter: SpecFilter): { where: string; params: Array<string | number> } {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (filter.status && filter.status.length > 0) {
      clauses.push(`status IN (${filter.status.map(() => "?").join(",")})`);
      params.push(...filter.status);
    }
    if (filter.type && filter.type.length > 0) {
      clauses.push(`type IN (${filter.type.map(() => "?").join(",")})`);
      params.push(...filter.type);
    }
    if (filter.nature && filter.nature.length > 0) {
      clauses.push(`nature IN (${filter.nature.map(() => "?").join(",")})`);
      params.push(...filter.nature);
    }
    if (filter.origin && filter.origin.length > 0) {
      clauses.push(`origin IN (${filter.origin.map(() => "?").join(",")})`);
      params.push(...filter.origin);
    }
    if (filter.missingEvidence) {
      clauses.push(`sources_json = '[]'`);
    }
    return { where: clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "", params };
  }

  idsByFilter(filter: SpecFilter): string[] {
    const { where, params } = this.buildFilterWhere(filter);
    const rows = this.db.prepare(`SELECT id FROM spec${where} ORDER BY id`).all(...params) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  /**
   * Reconstruct full SpecNodes for a filter directly from the index (WS2
   * lazy-load): one filtered SELECT, no id round-trip, no .md parse. Edges are
   * fetched for the matching ids and reattached. Ordered by id.
   */
  queryNodes(filter: SpecFilter): SpecNode[] {
    const { where, params } = this.buildFilterWhere(filter);
    const rows = this.db
      .prepare(
        `SELECT id, type, status, nature, origin, confidence, title, sources_json, ears, review_json FROM spec${where} ORDER BY id`,
      )
      .all(...params) as SpecRow[];
    return this.attachEdges(rows);
  }

  /** Reconstruct SpecNodes for explicit ids (search / single get). Ordered by id. */
  nodesByIds(ids: string[]): SpecNode[] {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)];
    const rows: SpecRow[] = [];
    const CHUNK = 400; // stay under SQLite's host-parameter limit
    for (let i = 0; i < unique.length; i += CHUNK) {
      const chunk = unique.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => "?").join(",");
      const part = this.db
        .prepare(
          `SELECT id, type, status, nature, origin, confidence, title, sources_json, ears, review_json FROM spec WHERE id IN (${placeholders})`,
        )
        .all(...chunk) as SpecRow[];
      rows.push(...part);
    }
    rows.sort((a, b) => a.id.localeCompare(b.id));
    return this.attachEdges(rows);
  }

  nodeById(id: string): SpecNode | null {
    const nodes = this.nodesByIds([id]);
    return nodes.length > 0 ? nodes[0] : null;
  }

  /** Fetch edges for the given rows and reconstruct each SpecNode. */
  private attachEdges(rows: SpecRow[]): SpecNode[] {
    if (rows.length === 0) return [];
    const edgesBySpec = this.fetchEdges(rows.map((r) => r.id));
    return rows.map((row) => this.rowToNode(row, edgesBySpec.get(row.id) ?? []));
  }

  private fetchEdges(ids: string[]): Map<string, Edge[]> {
    const map = new Map<string, Edge[]>();
    if (ids.length === 0) return map;
    const CHUNK = 400;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => "?").join(",");
      const rows = this.db
        .prepare(`SELECT id, edge_type, to_id FROM spec_edge WHERE id IN (${placeholders})`)
        .all(...chunk) as Array<{ id: string; edge_type: string; to_id: string }>;
      for (const e of rows) {
        let arr = map.get(e.id);
        if (!arr) {
          arr = [];
          map.set(e.id, arr);
        }
        arr.push({ type: e.edge_type as EdgeType, to: e.to_id });
      }
    }
    return map;
  }

  /**
   * Reconstruct a SpecNode from an index row. Values were validated on the way
   * in (parseSpecNode), so this is a lossless cast, not a re-parse.
   */
  private rowToNode(row: SpecRow, edges: Edge[]): SpecNode {
    return {
      id: row.id,
      type: row.type as SpecType,
      ears: row.ears === null ? null : (row.ears as Ears),
      status: row.status as Status,
      nature: row.nature as Nature,
      origin: row.origin as Origin,
      confidence: row.confidence,
      title: row.title,
      sources: JSON.parse(row.sources_json) as Source[],
      edges,
      review: JSON.parse(row.review_json) as ReviewEvent[],
    };
  }

  /** Full-text search; the query is tokenized into OR-ed safe terms. */
  searchIds(text: string, limit = 50): string[] {
    const tokens = text
      .split(/[^A-Za-z0-9_]+/)
      .filter((t) => t.length > 0)
      .map((t) => `"${t}"`);
    if (tokens.length === 0) return [];
    const rows = this.db
      .prepare(
        `SELECT f.id FROM spec_fts f JOIN spec s ON s.id = f.id WHERE spec_fts MATCH ? ORDER BY rank LIMIT ?`,
      )
      .all(tokens.join(" OR "), limit) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  private insert(node: SpecNode, path: string, body: string): void {
    this.db
      .prepare(
        `INSERT INTO spec (id, file, type, status, nature, origin, confidence, title, sources_json, ears, review_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        node.id,
        path,
        node.type,
        node.status,
        node.nature,
        node.origin,
        node.confidence,
        node.title,
        JSON.stringify(node.sources),
        node.ears,
        JSON.stringify(node.review ?? []),
      );
    const insertEdge = this.db.prepare(`INSERT INTO spec_edge (id, edge_type, to_id) VALUES (?, ?, ?)`);
    for (const edge of node.edges) {
      insertEdge.run(node.id, edge.type, edge.to);
    }
    this.db
      .prepare(`INSERT INTO spec_fts (id, title, body) VALUES (?, ?, ?)`)
      .run(node.id, node.title, body);
  }
}