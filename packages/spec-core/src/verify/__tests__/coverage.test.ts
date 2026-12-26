import { describe, it, expect } from "vitest";
import { checkSourcePathPrefix, computeCoverage } from "../coverage.js";
import type { FactNode, Source } from "../../models/index.js";

const fn = (name: string, file: string, s: number, e: number): FactNode => ({
  id: `fact:${name}`, kind: "function", name, file, startLine: s, endLine: e, digest: "sha256:x",
});
const cite = (path: string, s: number, e: number): Source =>
  ({ path, startLine: s, endLine: e, digest: "", certainty: "static" });

const facts: FactNode[] = [
  fn("parse_value", "src/parse.c", 10, 20),
  fn("free_value", "src/parse.c", 22, 30),
  { id: "fact:M", kind: "macro", name: "M", file: "src/util.h", startLine: 1, endLine: 2, digest: "sha256:x" },
  { id: "fact:I", kind: "include", name: "<stdio.h>", file: "src/parse.c", startLine: 1, endLine: 1, digest: "sha256:x" },
];

const mixed: FactNode[] = [
  ...facts,
  { id: "fact:C", kind: "class", name: "Config", file: "src/config.py", startLine: 5, endLine: 40, digest: "sha256:x" },
  { id: "fact:IMP", kind: "import", name: "os", file: "src/config.py", startLine: 1, endLine: 1, digest: "sha256:x" },
  { id: "fact:B", kind: "block", name: "blk", file: "src/config.py", startLine: 2, endLine: 3, digest: "sha256:x" },
  { id: "fact:A", kind: "annotation", name: "ann", file: "src/config.py", startLine: 4, endLine: 4, digest: "sha256:x" },
];

describe("computeCoverage", () => {
  it("counts only definition-like facts in the denominator", () => {
    const r = computeCoverage(facts, []);
    expect(r.denominator).toBe(3);
    expect(r.covered).toBe(0);
    expect(r.gaps).toHaveLength(3);
    expect(r.gaps.map((g) => g.name).sort()).toEqual(["M", "free_value", "parse_value"]);
  });
  it("marks a fact covered when a node cites its exact range", () => {
    const nodes = [{ id: "a", sources: [cite("src/parse.c", 10, 20)] }];
    const r = computeCoverage(facts, nodes);
    expect(r.covered).toBe(1);
    expect(r.gaps.map((g) => g.name)).toEqual(["free_value", "M"]);
  });
  it("groups byModule by file basename", () => {
    const r = computeCoverage(facts, []);
    expect(r.byModule).toEqual({ "parse.c": { covered: 0, total: 2 }, "util.h": { covered: 0, total: 1 } });
  });
  it("filters by module and kind", () => {
    expect(computeCoverage(facts, [], { module: "parse.c" }).denominator).toBe(2);
    expect(computeCoverage(facts, [], { kind: "macro" }).denominator).toBe(1);
  });
  it("handles an empty denominator without NaN or throw", () => {
    const r = computeCoverage([], []);
    expect(r).toMatchObject({ denominator: 0, covered: 0, gaps: [], byModule: {} });
  });
  it("counts class AND block facts in the denominator (old extractors map class→block)", () => {
    const r = computeCoverage(mixed, []);
    expect(r.denominator).toBe(5);
    const cfgGap = r.gaps.find((g) => g.name === "Config");
    expect(cfgGap).toMatchObject({ kind: "class", path: "src/config.py", startLine: 5, endLine: 40 });
    const blkGap = r.gaps.find((g) => g.name === "blk");
    expect(blkGap).toMatchObject({ kind: "block", path: "src/config.py" });
    expect(r.byModule["config.py"]).toEqual({ covered: 0, total: 2 });
  });
  it("excludes import/annotation facts from the denominator", () => {
    const r = computeCoverage(mixed, []);
    expect(r.gaps.map((g) => g.name).sort()).toEqual(["Config", "M", "blk", "free_value", "parse_value"]);
  });
  it("kind filter accepts class", () => {
    expect(computeCoverage(mixed, [], { kind: "class" }).denominator).toBe(1);
  });
});

describe("checkSourcePathPrefix", () => {
  it("warns when every citation carries a prefix no fact file carries", () => {
    const w = checkSourcePathPrefix(
      ["src/a.c", "src/b.c"],
      ["repo/src/a.c", "repo/src/b.c"],
    );
    expect(w).toMatch(/prefix|mismatch/i);
  });

  it("warns in the reverse direction (facts prefixed, citations bare)", () => {
    const w = checkSourcePathPrefix(["repo/src/a.c"], ["src/a.c"]);
    expect(w).toMatch(/prefix|mismatch/i);
  });

  it("returns null when paths agree", () => {
    expect(checkSourcePathPrefix(["src/a.c"], ["src/a.c"])).toBeNull();
    expect(checkSourcePathPrefix(["cov.c"], ["cov.c"])).toBeNull();
  });

  it("returns null when either side is empty", () => {
    expect(checkSourcePathPrefix([], ["repo/a.c"])).toBeNull();
    expect(checkSourcePathPrefix(["src/a.c"], [])).toBeNull();
  });

  it("returns null on partial overlap (not a systematic prefix mismatch)", () => {
    expect(checkSourcePathPrefix(["src/a.c", "lib/b.c"], ["src/a.c", "docs/x.md"])).toBeNull();
  });
});