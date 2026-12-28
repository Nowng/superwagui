import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadFacts, scanRepo } from "../scan.js";

/**
 * WS3 memory benchmark — scan a large synthetic fixture and report the
 * measured cost of the streaming `scanRepo` write path.
 *
 * The pre-WS3 implementation accumulated every fact into an in-memory array
 * and serialized the whole set with a single `JSON.stringify`, so peak memory
 * grew O(total facts). The streaming rewrite emits one fact (and one cache
 * entry) per file and releases it, bounding transient memory to O(file).
 *
 * Measurement note: `scanRepo` is synchronous, so true peak RSS cannot be
 * sampled from the same thread mid-walk. This test therefore (a) asserts
 * correctness + completion at scale, (b) reports elapsed time and heap/RSS
 * high-water figures via `process.memoryUsage()` / `process.resourceUsage()`,
 * and (c) keeps a loose heap-growth bound as a regression guard. The genuine
 * peak-RSS number for a fixture of this size is measured out-of-band (fresh
 * child process) and reported alongside; see the v1.8 WS3 summary.
 */

// ~30k synthetic facts: 100 C files × 300 function definitions. Each
// `int fn_<f>_<i>(void) { return <i>; }` line yields exactly one function
// fact, so the cold scan produces ≈ FILES * FUNCS_PER_FILE facts.
const FILES = 100;
const FUNCS_PER_FILE = 300;
const EXPECTED_MIN_FACTS = FILES * FUNCS_PER_FILE; // 30_000

function makeFixture(dir: string): void {
  mkdirSync(join(dir, "src"), { recursive: true });
  for (let f = 0; f < FILES; f += 1) {
    const lines: string[] = [];
    for (let i = 0; i < FUNCS_PER_FILE; i += 1) {
      lines.push(`int fn_${f}_${i}(void) { return ${i}; }`);
    }
    writeFileSync(join(dir, "src", `bench_${f}.c`), `${lines.join("\n")}\n`);
  }
}

const mb = (bytes: number): number => bytes / 1024 / 1024;

describe("scanRepo memory benchmark (WS3 streaming)", () => {
  let repo: string;
  let out: string;

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "swg-mem-repo-"));
    makeFixture(repo);
    out = mkdtempSync(join(tmpdir(), "swg-mem-out-"));
  });

  afterAll(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it("scans tens of thousands of facts with bounded memory and correct output", () => {
    const factsPath = join(out, "facts.json");
    const gc = (globalThis as { gc?: () => void }).gc;

    // Baseline high-water figures (best-effort; gc only under --expose-gc).
    gc?.();
    const heapBefore = process.memoryUsage().heapUsed;
    const rssBefore = process.memoryUsage().rss;
    const maxRssBefore = process.resourceUsage().maxRSS; // KB, monotonic high-water

    const t0 = performance.now();
    const r = scanRepo({ repoRoot: repo, outPath: factsPath, incremental: true });
    const elapsedMs = performance.now() - t0;

    gc?.();
    const heapAfter = process.memoryUsage().heapUsed;
    const rssAfter = process.memoryUsage().rss;
    const maxRssAfter = process.resourceUsage().maxRSS; // KB

    // --- correctness at scale -------------------------------------------------
    expect(r.fileCount).toBe(FILES);
    expect(r.factCount).toBeGreaterThanOrEqual(EXPECTED_MIN_FACTS);
    expect(r.byLanguage.c).toBe(r.factCount); // fixture is pure C
    expect(r.cached).toBe(0); // cold scan: nothing cached yet

    const loaded = loadFacts(factsPath);
    expect(loaded.facts.length).toBe(r.factCount);
    expect(loaded.fileCount).toBe(FILES);

    // incremental re-run hits the cache for every file
    const r2 = scanRepo({ repoRoot: repo, outPath: factsPath, incremental: true });
    expect(r2.cached).toBe(FILES);
    expect(r2.factCount).toBe(r.factCount);

    // --- report + regression guard --------------------------------------------
    const heapGrowthMB = mb(heapAfter - heapBefore);
    const peakRssMB = mb(Math.max(rssBefore, rssAfter));
    const maxRssDeltaMB = mb((maxRssAfter - maxRssBefore) * 1024);
    // eslint-disable-next-line no-console
    console.log(
      `[scan-memory] facts=${r.factCount} files=${r.fileCount} ` +
        `elapsed=${elapsedMs.toFixed(0)}ms heapGrowth=${heapGrowthMB.toFixed(1)}MB ` +
        `peakRss=${peakRssMB.toFixed(0)}MB maxRssDelta=${maxRssDeltaMB.toFixed(0)}MB`,
    );

    // Streaming must not retain the whole fact set in heap. A generous bound
    // catches gross regressions (the old O(N) accumulation would balloon
    // retained heap well past this); it is deliberately not a tight peak
    // assertion because synchronous peak isolation is not observable in-thread.
    expect(heapGrowthMB).toBeLessThan(256);
    // Completion guard: a large-fixture walk must not hang or degenerate.
    expect(elapsedMs).toBeLessThan(60_000);
  });
});