import { describe, it, expect } from "vitest";
import { parseCandidates } from "../index.js";
import { SpecCandidateSchema } from "../candidate.js";

const base = {
  id: "req.x",
  type: "requirement",
  statement: "WHEN x, THE SYSTEM SHALL y.",
  sources: [],
};

describe("SpecCandidateSchema (W-1: ears is a pattern name, never free text)", () => {
  it("accepts the five EARS pattern names", () => {
    for (const ears of ["ubiquitous", "event", "state", "unwanted", "optional"]) {
      expect(SpecCandidateSchema.safeParse({ ...base, ears }).success).toBe(true);
    }
  });
  it("rejects a full EARS sentence in ears — fail loudly, never null silently", () => {
    const r = SpecCandidateSchema.safeParse({ ...base, ears: "WHEN x, THE SYSTEM SHALL y." });
    expect(r.success).toBe(false);
  });
  it("parseCandidates reports the offending path", () => {
    expect(() => parseCandidates([{ ...base, ears: "event-driven" }])).toThrow(/\[0\.ears\]/);
  });
});