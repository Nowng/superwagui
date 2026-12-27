import { z } from "zod";
import { CitationSchema } from "./citation.js";
import { EarsSchema } from "./spec.js";

/**
 * A requirement-shaped spec item extracted by the host model.
 * `ears` names the EARS pattern the statement follows — one of the five
 * pattern names (never the full sentence; the full EARS sentence belongs
 * in `statement`). Invalid values fail schema validation loudly instead of
 * being silently nulled at seed time (W-1).
 * `sources` may be empty: a candidate without resolvable evidence is
 * reported as unverified, never silently dropped (unknown discipline).
 */
export const SpecCandidateSchema = z.object({
  id: z.string(),
  type: z.literal("requirement"),
  ears: EarsSchema,
  statement: z.string(),
  sources: z.array(CitationSchema),
});

export type SpecCandidate = z.infer<typeof SpecCandidateSchema>;