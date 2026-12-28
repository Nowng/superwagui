import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SpecNode } from "../../models/index.js";
import { SpecStore } from "../store/store.js";

/**
 * v1.8 WS2 / T12 — benchmark fallback (in-memory scan) vs indexed (SQLite/FTS5)
 * query/search latency across several store sizes, per the WS2 acceptance
 * criterion ("report fallback vs indexed query/search performance").
 *
 * Each size gets its own isolated temp store seeded with synthetic specs
 * carrying real body text (so search() has genuine work). Both code paths are
 * measured on the same data set; correctness is guarded by asserting identical
 * results. The point is to locate any crossover where the index starts to pay
 * for itself — a single size can mislead (SQLite per-call overhead can dominate
 * at small N, so we sweep sizes instead of trusting one data point).
 */

const node = (over: Partial<SpecNode>): SpecNode => ({
  id: "req.bench",
  type: "requirement",
  ears: null,
  status: "generated",
  nature: "technical",
  origin: "explicit",
  confidence: 0.5,
  title: "Bench requirement",
  sources: [],
  edges: [],
  review: [],
  ...over,
});

/** Mean wall-time (ms) of `fn` over `iters` calls, after one warmup call. */
const meanMs = (fn: () => void, iters: number): number => {
  fn(); // warmup (JIT, page cache)
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn();
  return (performance.now() - t0) / iters;
};

type BenchResult = {
  n: number;
  fbQueryMs: number;
  idxQueryMs: number;
  fbSearchMs: number;
  idxSearchMs: number;
};

/** Seed + measure fallback and indexed query/search for `n` specs in isolation. */
const benchAt = (n: number, iters: number): BenchResult => {
  const storeRoot = mkdtempSync(join(tmpdir(), "spwg-bench-"));
  const sourceRoot = mkdtempSync(join(tmpdir(), "spwg-bench-src-"));
  try {
    // Phase 1: seed (no index built yet).
    const seedStore = SpecStore.open(storeRoot, { sourceRoot, create: true });
    for (let i = 0; i < n; i++) {
      seedStore.upsert(node({ id: `req.bench.${i}`, title: `Bench requirement ${i}` }), {
        body: `Bench body text number ${i}. The quick brown fox jumps over the lazy dog ${i}.`,
      });
    }
    seedStore.close();

    // Phase 2: fallback measurements (no index.db exists -> fallback path).
    const fbStore = SpecStore.open(storeRoot, { sourceRoot });
    if (fbStore.indexState.state !== "fallback") throw new Error(`expected fallback, got ${fbStore.indexState.state}`);
    const fbQueryMs = meanMs(() => fbStore.query({ status: ["generated"] }), iters);
    const fbSearchMs = meanMs(() => fbStore.search("Bench", 50), iters);
    const fbQueryIds = fbStore.query({ status: ["generated"] }).map((x) => x.id);
    const fbSearchIds = fbStore.search("Bench", 50).map((x) => x.id);
    fbStore.close();

    // Phase 3: build the index.
    const builder = SpecStore.open(storeRoot, { sourceRoot });
    builder.rebuildIndex();
    builder.close();

    // Phase 4: indexed measurements (fresh index.db -> indexed path).
    const idxStore = SpecStore.open(storeRoot, { sourceRoot });
    if (idxStore.indexState.state !== "loaded") throw new Error(`expected loaded, got ${idxStore.indexState.state}`);
    const idxQueryMs = meanMs(() => idxStore.query({ status: ["generated"] }), iters);
    const idxSearchMs = meanMs(() => idxStore.search("Bench", 50), iters);
    const idxQueryIds = idxStore.query({ status: ["generated"] }).map((x) => x.id);
    const idxSearchIds = idxStore.search("Bench", 50).map((x) => x.id);
    idxStore.close();

    // Correctness: indexed results must equal fallback results.
    if (JSON.stringify(idxQueryIds) !== JSON.stringify(fbQueryIds)) throw new Error("query results diverge fallback vs indexed");
    if (JSON.stringify(idxSearchIds) !== JSON.stringify(fbSearchIds)) throw new Error("search results diverge fallback vs indexed");
    if (fbQueryIds.length !== n) throw new Error(`expected ${n} query results, got ${fbQueryIds.length}`);

    return { n, fbQueryMs, idxQueryMs, fbSearchMs, idxSearchMs };
  } finally {
    rmSync(storeRoot, { recursive: true, force: true });
    rmSync(sourceRoot, { recursive: true, force: true });
  }
};

describe("v1.8 WS2/T12 — fallback vs indexed query/search benchmark", () => {
  it("reports fallback vs indexed latency across sizes with identical results", () => {
    const sizes = [500, 2000, 8000];
    const iters = 30;
    const results = sizes.map((n) => benchAt(n, iters));

    const fmt = (ms: number) => ms.toFixed(3);
    const speedup = (fb: number, idx: number) => (idx > 0 ? (fb / idx).toFixed(2) : "inf");
    const lines = results.map((r) =>
      `  N=${String(r.n).padStart(4)}  ` +
      `query fb=${fmt(r.fbQueryMs)}ms idx=${fmt(r.idxQueryMs)}ms (${speedup(r.fbQueryMs, r.idxQueryMs)}x)  ` +
      `search fb=${fmt(r.fbSearchMs)}ms idx=${fmt(r.idxSearchMs)}ms (${speedup(r.fbSearchMs, r.idxSearchMs)}x)`,
    );
    // eslint-disable-next-line no-console
    console.info(`[T12 benchmark] iters=${iters}  (speedup = fallback/indexed; >1 means index is faster)\n${lines.join("\n")}`);

    // Sanity: every size exercised both paths and produced results.
    for (const r of results) {
      expect(r.fbQueryMs).toBeGreaterThan(0);
      expect(r.idxQueryMs).toBeGreaterThan(0);
    }
  });
});
