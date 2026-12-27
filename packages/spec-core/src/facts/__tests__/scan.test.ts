import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultFactsPath, factsAreStale, factsMigrationHint, legacyFactsPath, loadFacts, newestSourceMtime, scanRepo } from "../scan.js";

const FIXTURE_SRC = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "scan-repo");

let repo: string;
let out: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "wagui-scan-"));
  cpSync(FIXTURE_SRC, repo, { recursive: true });
  out = mkdtempSync(join(tmpdir(), "wagui-scan-out-"));
});
afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(out, { recursive: true, force: true });
});

describe("scanRepo", () => {
  it("scans registered languages and skips excluded dirs", () => {
    const factsPath = join(out, "facts.json");
    const r = scanRepo({ repoRoot: repo, outPath: factsPath });
    expect(r.fileCount).toBe(2);
    expect(r.byLanguage.c).toBeGreaterThanOrEqual(1);
    expect(r.byLanguage.python).toBeGreaterThanOrEqual(1);
    expect(r.byKind.function).toBeGreaterThanOrEqual(3);
    expect(loadFacts(factsPath).facts.length).toBe(r.factCount);
  });

  it("reports skipped unsupported extensions without breaking counts", () => {
    writeFileSync(join(repo, "README.md"), "# docs\n");
    writeFileSync(join(repo, "LICENSE"), "MIT\n");
    const factsPath = join(out, "facts.json");
    const r = scanRepo({ repoRoot: repo, outPath: factsPath });
    expect(r.fileCount).toBe(2); // unchanged: only registered languages count
    expect(r.skipped[".txt"]).toBe(1); // fixture readme.txt
    expect(r.skipped[".md"]).toBe(1);
    expect(r.skipped[".c"] ?? 0).toBe(0);
    expect(r.skipped["(none)"] ?? 0).toBe(0); // extensionless files ignored
  });

  it("incremental rerun reuses cache; edited file re-extracts", () => {
    const factsPath = join(out, "facts.json");
    scanRepo({ repoRoot: repo, outPath: factsPath, incremental: true }); // cached: 0
    const second = scanRepo({ repoRoot: repo, outPath: factsPath, incremental: true });
    expect(second.cached).toBe(2);
    appendFileSync(join(repo, "sample.c"), "\nint extra_fn(void) { return 1; }\n");
    const third = scanRepo({ repoRoot: repo, outPath: factsPath, incremental: true });
    expect(third.cached).toBe(1); // sample.c re-extracted, sample.py cached
  });

  it("defaults the facts file to <repo>/.superwagui/facts.json (W-8)", () => {
    const r = scanRepo({ repoRoot: repo });
    expect(r.outPath).toBe(join(repo, ".superwagui", "facts.json"));
    expect(existsSync(r.outPath)).toBe(true);
  });

  it("excludes the .superwagui state dir from the scan walk", () => {
    mkdirSync(join(repo, ".superwagui"));
    writeFileSync(join(repo, ".superwagui", "session.json"), "{}\n");
    const factsPath = join(out, "facts.json");
    const r = scanRepo({ repoRoot: repo, outPath: factsPath });
    expect(r.fileCount).toBe(2); // fixture sources only
    expect(r.skipped[".json"] ?? 0).toBe(0);
  });
});

describe("newestSourceMtime / factsAreStale", () => {
  it("factsAreStale is true when the facts file is missing", () => {
    expect(factsAreStale(repo, join(out, "nope.json"))).toBe(true);
  });

  it("factsAreStale is false when facts are newer than every source", () => {
    const factsPath = join(out, "facts.json");
    scanRepo({ repoRoot: repo, outPath: factsPath });
    expect(factsAreStale(repo, factsPath)).toBe(false);
  });

  it("factsAreStale is true when a source file is newer than the facts", () => {
    const factsPath = join(out, "facts.json");
    scanRepo({ repoRoot: repo, outPath: factsPath });
    const future = new Date(Date.now() + 5000);
    utimesSync(join(repo, "sample.c"), future, future);
    expect(factsAreStale(repo, factsPath)).toBe(true);
  });

  it("newestSourceMtime skips excluded dirs and unsupported files", () => {
    const future = new Date(Date.now() + 5000);
    mkdirSync(join(repo, "node_modules"));
    writeFileSync(join(repo, "node_modules", "sample.c"), "int nm(void) { return 0; }\n");
    utimesSync(join(repo, "node_modules", "sample.c"), future, future);
    writeFileSync(join(repo, "README.md"), "# docs\n");
    utimesSync(join(repo, "README.md"), future, future);
    expect(newestSourceMtime(repo)).toBeLessThan(future.getTime());
  });
});

describe("factsMigrationHint", () => {
  it("returns null when the current default exists, even if legacy also exists", () => {
    mkdirSync(join(repo, ".superwagui"), { recursive: true });
    writeFileSync(defaultFactsPath(repo), "{}");
    mkdirSync(join(repo, "facts"), { recursive: true });
    writeFileSync(legacyFactsPath(repo), "{}");
    expect(factsMigrationHint(repo, "spwg scan")).toBeNull();
  });

  it("returns null when neither location exists", () => {
    expect(factsMigrationHint(repo, "spwg scan")).toBeNull();
  });

  it("recommends the scan command when only the legacy file exists, leaving it untouched", () => {
    mkdirSync(join(repo, "facts"), { recursive: true });
    writeFileSync(legacyFactsPath(repo), '{"legacy":true}');
    const hint = factsMigrationHint(repo, "spwg scan /repo");
    expect(hint).toContain("legacy facts/facts.json found");
    expect(hint).toContain("spwg scan /repo");
    expect(hint).toContain(".superwagui/facts.json");
    // not read, not moved: the legacy file is exactly as it was
    expect(readFileSync(legacyFactsPath(repo), "utf8")).toBe('{"legacy":true}');
    expect(existsSync(defaultFactsPath(repo))).toBe(false);
  });
});

describe("loadFacts", () => {
  it("throws a clear message on missing or invalid file", () => {
    expect(() => loadFacts(join(out, "missing.json"))).toThrow(/facts file/);
  });
});