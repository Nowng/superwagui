import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { checkDrift } from "../drift.js";
import { computeDigest } from "../digest.js";
import type { FactNode, Source } from "../../models/index.js";

const FIX = join(__dirname, "fixtures", "drift");
const fileAbs = join(FIX, "a.c");

const src = (s: number, e: number, digest: string): Source =>
  ({ path: "a.c", startLine: s, endLine: e, digest, certainty: "static" });
const factOf = (kind: FactNode["kind"], name: string, s: number, e: number, digest: string): FactNode => ({
  id: `fact:${name}:${s}`, kind, name, file: "a.c", startLine: s, endLine: e, digest,
});
const fact = (name: string, s: number, e: number, digest: string): FactNode => factOf("function", name, s, e, digest);

describe("checkDrift", () => {
  it("clean when the cited range still holds the same digest", () => {
    const d = computeDigest(fileAbs, 1, 3);
    const r = checkDrift([{ id: "n1", sources: [src(1, 3, d)] }], [fact("f", 1, 3, d)], FIX);
    expect(r).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
  });
  it("changed when content at the cited range differs", () => {
    const d = "sha256:stale";
    const r = checkDrift([{ id: "n1", sources: [src(1, 3, d)] }], [fact("f", 1, 3, computeDigest(fileAbs, 1, 3))], FIX);
    expect(r.drift).toHaveLength(1);
    expect(r.drift[0]).toMatchObject({ specId: "n1", kind: "changed", oldRange: [1, 3], newDigest: computeDigest(fileAbs, 1, 3) });
  });
  it("moved when the same digest exists at a different range in the file", () => {
    const d = computeDigest(fileAbs, 1, 3);
    const r = checkDrift(
      [{ id: "n1", sources: [src(1, 3, d)] }],
      [fact("f", 6, 8, d), fact("g", 1, 3, "sha256:other")],
      FIX,
    );
    expect(r.drift).toEqual([
      expect.objectContaining({ specId: "n1", kind: "moved", oldRange: [1, 3], newRange: [6, 8] }),
    ]);
  });
  it("clean when the same digest appears twice and the citation matches the later occurrence (F6)", () => {
    const d = computeDigest(fileAbs, 1, 3);
    const r = checkDrift(
      [{ id: "n1", sources: [src(6, 8, d)] }],
      [fact("f", 1, 3, d), fact("g", 6, 8, d)],
      FIX,
    );
    expect(r).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
  });
  it("missing when the file has no fact matching by range, digest, or overlap", () => {
    const r = checkDrift(
      [{ id: "n1", sources: [src(100, 110, "sha256:gone")] }],
      [fact("f", 1, 3, computeDigest(fileAbs, 1, 3))],
      FIX,
    );
    expect(r.drift).toEqual([expect.objectContaining({ specId: "n1", kind: "missing", oldRange: [100, 110] })]);
  });
  it("clean when no fact covers the cited range but the digest still matches (B-1)", () => {
    // Constants/config lines are not indexed as facts; an unchanged citation
    // must not be reported as drift.
    const d = computeDigest(fileAbs, 5, 5);
    const r = checkDrift([{ id: "n1", sources: [src(5, 5, d)] }], [fact("f", 1, 3, "sha256:other")], FIX);
    expect(r).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
  });
  it("changed when no fact covers the cited range and the digest differs (B-1)", () => {
    const r = checkDrift(
      [{ id: "n1", sources: [src(5, 5, "sha256:stale")] }],
      [fact("f", 1, 3, computeDigest(fileAbs, 1, 3))],
      FIX,
    );
    expect(r.drift).toHaveLength(1);
    expect(r.drift[0]).toMatchObject({ specId: "n1", kind: "changed", oldRange: [5, 5], newDigest: computeDigest(fileAbs, 5, 5) });
  });
  it("missing when the file is gone", () => {
    const r = checkDrift(
      [{ id: "n1", sources: [{ path: "nope.c", startLine: 1, endLine: 3, digest: "sha256:x", certainty: "static" }] }],
      [],
      FIX,
    );
    expect(r.drift).toEqual([expect.objectContaining({ specId: "n1", kind: "missing", path: "nope.c" })]);
  });
  it("empty-digest sources are unverifiable, never clean", () => {
    const r = checkDrift([{ id: "n1", sources: [src(1, 3, "")] }], [], FIX);
    expect(r.clean).toBe(0);
    expect(r.unverifiableIds).toEqual(["n1"]);
    expect(r.drift).toEqual([]);
  });
});

describe("checkDrift is kind-agnostic (class facts)", () => {
  it("changed when content at the cited range differs", () => {
    const r = checkDrift(
      [{ id: "n1", sources: [src(1, 3, "sha256:stale")] }],
      [factOf("class", "Config", 1, 3, computeDigest(fileAbs, 1, 3))],
      FIX,
    );
    expect(r.drift[0]).toMatchObject({ specId: "n1", kind: "changed", oldRange: [1, 3] });
  });
  it("moved when the same digest exists at a different range", () => {
    const d = computeDigest(fileAbs, 1, 3);
    const r = checkDrift(
      [{ id: "n1", sources: [src(1, 3, d)] }],
      [factOf("class", "Config", 6, 8, d), factOf("function", "g", 1, 3, "sha256:other")],
      FIX,
    );
    expect(r.drift).toEqual([
      expect.objectContaining({ specId: "n1", kind: "moved", oldRange: [1, 3], newRange: [6, 8] }),
    ]);
  });
  it("missing when no class fact matches by range, digest, or overlap", () => {
    const r = checkDrift(
      [{ id: "n1", sources: [src(100, 110, "sha256:gone")] }],
      [factOf("class", "Config", 1, 3, computeDigest(fileAbs, 1, 3))],
      FIX,
    );
    expect(r.drift).toEqual([expect.objectContaining({ specId: "n1", kind: "missing", oldRange: [100, 110] })]);
  });
  it("clean when a class fact still holds the cited digest", () => {
    const d = computeDigest(fileAbs, 1, 3);
    const r = checkDrift([{ id: "n1", sources: [src(1, 3, d)] }], [factOf("class", "Config", 1, 3, d)], FIX);
    expect(r).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
  });
});