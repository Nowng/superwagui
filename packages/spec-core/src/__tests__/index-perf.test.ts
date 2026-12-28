import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SpecNode } from "../models/index.js";
import { SpecStore } from "../store/store.js";

/**
 * v1.8 WS2 / T12 — benchmark fallback (in-memory scan) vs indexed (SQLite/FTS5)
 * query/search latency across several store sizes, per the WS2 acceptance
 * criterion ("report fallback vs indexed query/search performance").
 *
 * METRIC: COLD-START. A CLI invocation opens the store, runs one query/search,
 * and exits — it never reaches the "warm" state in which the fallback has
 * already parsed every spec into an in-memory Map. So we measure the wall time
 * of the FIRST query / FIRST search on a freshly opened store. That is exactly
 * what the lazy-load index optimizes:
 *
 *   - fallback: the first query triggers ensureLoaded(), which reads and
 *     parses EVERY spec file (O(N) file I/O + frontmatter parse) before it can
 *     filter — cost grows with store size regardless of how selective the query
 *     is.
 *   - indexed: the first query reconstructs only the MATCHING rows from SQLite
 *     (queryNodes / searchIds+nodesByIds) and never parses the .md tree.
 *
 * query and search are each timed on their OWN fresh store so the fallback
 * pays its parse cost for both (otherwise the second op would ride on the
 * first op's already-loaded Map and look artificially cheap).
 *
 * A warm / repeated-call metric would flatter the fallback (its warmup pays the
 * full parse once, then scans an in-memory Map at ~ns/op) and hide the index's
 * benefit — which is why the earlier warm benchmark showed the index "slower"
 * at every size. We report cold-start for that reason. (Trade-off noted: for a
 * long-lived process issuing many queries against an already-loaded store, the
 * fallback's in-memory scan is faster per call; the index wins on cold-start
 * latency and on memory footprint, which is the CLI-relevant regime.)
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

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Wall-time (ms) of a single call to `fn`. */
const onceMs = (fn: () => void): number => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};

type BenchResult = {
  n: number;
  fbQueryMs: number;
  idxQueryMs: number;
  fbSearchMs: number;
  idxSearchMs: number;
};

/** Seed + measure cold-start fallback and indexed query/search for `n` specs. */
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

    // Phase 2: fallback cold-start (no index.db -> fallback path; the first
    // query/search triggers ensureLoaded, parsing every spec). Each op gets a
    // fresh store so both pay the parse.
    const fbQueryTimes: number[] = [];
    const fbSearchTimes: number[] = [];
    let fbQueryIds: string[] = [];
    let fbSearchIds: string[] = [];
    for (let k = 0; k < iters; k++) {
      const s = SpecStore.open(storeRoot, { sourceRoot });
      if (s.indexState!.state !== "fallback") throw new Error(`expected fallback, got ${s.indexState!.state}`);
      fbQueryTimes.push(onceMs(() => { fbQueryIds = s.query({ status: ["generated"] }).map((x) => x.id); }));
      s.close();
    }
    for (let k = 0; k < iters; k++) {
      const s = SpecStore.open(storeRoot, { sourceRoot });
      fbSearchTimes.push(onceMs(() => { fbSearchIds = s.search("Bench", 50).map((x) => x.id); }));
      s.close();
    }

    // Phase 3: build the index.
    const builder = SpecStore.open(storeRoot, { sourceRoot });
    builder.rebuildIndex();
    builder.close();

    // Phase 4: indexed cold-start (fresh index.db -> indexed path; first
    // query/search reconstruct only matching rows from SQLite, no full parse).
    const idxQueryTimes: number[] = [];
    const idxSearchTimes: number[] = [];
    let idxQueryIds: string[] = [];
    let idxSearchIds: string[] = [];
    for (let k = 0; k < iters; k++) {
      const s = SpecStore.open(storeRoot, { sourceRoot });
      if (s.indexState!.state !== "loaded") throw new Error(`expected loaded, got ${s.indexState!.state}`);
      idxQueryTimes.push(onceMs(() => { idxQueryIds = s.query({ status: ["generated"] }).map((x) => x.id); }));
      s.close();
    }
    for (let k = 0; k < iters; k++) {
      const s = SpecStore.open(storeRoot, { sourceRoot });
      idxSearchTimes.push(onceMs(() => { idxSearchIds = s.search("Bench", 50).map((x) => x.id); }));
      s.close();
    }

    // Correctness: indexed results must equal fallback results.
    if (JSON.stringify(idxQueryIds) !== JSON.stringify(fbQueryIds)) throw new Error("query results diverge fallback vs indexed");
    if (JSON.stringify(idxSearchIds) !== JSON.stringify(fbSearchIds)) throw new Error("search results diverge fallback vs indexed");
    if (fbQueryIds.length !== n) throw new Error(`expected ${n} query results, got ${fbQueryIds.length}`);

    return {
      n,
      fbQueryMs: median(fbQueryTimes),
      idxQueryMs: median(idxQueryTimes),
      fbSearchMs: median(fbSearchTimes),
      idxSearchMs: median(idxSearchTimes),
    };
  } finally {
    rmSync(storeRoot, { recursive: true, force: true });
    rmSync(sourceRoot, { recursive: true, force: true });
  }
};

describe("v1.8 WS2/T12 — fallback vs indexed COLD-START query/search benchmark", () => {
  it(
    "reports cold-start fallback vs indexed latency across sizes with identical results",
    () => {
      const sizes = [500, 2000, 8000];
      const iters = 5;
      const results = sizes.map((n) => benchAt(n, iters));

      const fmt = (ms: number) => ms.toFixed(3);
      const speedup = (fb: number, idx: number) => (idx > 0 ? (fb / idx).toFixed(2) : "inf");
      const lines = results.map((r) =>
        `  N=${String(r.n).padStart(4)}  ` +
        `query fb=${fmt(r.fbQueryMs)}ms idx=${fmt(r.idxQueryMs)}ms (${speedup(r.fbQueryMs, r.idxQueryMs)}x)  ` +
        `search fb=${fmt(r.fbSearchMs)}ms idx=${fmt(r.idxSearchMs)}ms (${speedup(r.fbSearchMs, r.idxSearchMs)}x)`,
      );
      // eslint-disable-next-line no-console
      console.info(
        `[T12 benchmark] COLD-START, median of ${iters} fresh-store runs  (speedup = fallback/indexed; >1 means index is faster)\n${lines.join("\n")}`,
      );

      // Sanity: every size exercised both paths and produced results.
      for (const r of results) {
        expect(r.fbQueryMs).toBeGreaterThan(0);
        expect(r.idxQueryMs).toBeGreaterThan(0);
      }
    },
    120_000,
  );
});