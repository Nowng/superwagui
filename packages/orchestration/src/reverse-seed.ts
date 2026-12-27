// Reverse-path seeding: map mined spec candidates onto SpecStore nodes.
// Mining (code → candidates) is host-model work (see the wg-reverse skill);
// this module is the mechanical half: verify citations, map to SpecNode,
// and report per-candidate verdicts. Unknown discipline: a candidate whose
// citations do not resolve lands in the `unknown` rework pool — it is
// reported, never silently dropped.
import {
  verifyCandidates,
  passRate,
  type SpecCandidate,
  type SpecNode,
  type Status,
} from '@superwagui/spec-core';

export type SeededSpec = {
  candidate: SpecCandidate;
  verified: boolean;
  /** `under_review` when verified, `unknown` otherwise (unknown discipline). */
  status: Status;
  node: SpecNode;
};

export type SeedReport = {
  seeded: SeededSpec[];
  /** Candidates with ≥1 resolvable source citation (passRate semantics). */
  passed: number;
  total: number;
  rate: number;
};

function firstSentence(statement: string): string {
  const trimmed = statement.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^.+?[.!?](\s|$)/);
  const sentence = (match ? match[0] : trimmed).trim();
  return sentence.length > 100 ? `${sentence.slice(0, 97)}...` : sentence;
}

/** Map a mined candidate to a SpecNode. Mined specs are technical/inferred
 *  by nature; the EARS sentence (the candidate's `statement`) becomes the
 *  markdown body (caller's job), the title is its first sentence. */
export function candidateToNode(candidate: SpecCandidate, verified: boolean): SpecNode {
  return {
    id: candidate.id,
    type: candidate.type,
    // SpecCandidateSchema validates `ears` against the EARS enum at parse
    // time, so an invalid pattern name fails the seed loudly instead of
    // being silently nulled here (W-1).
    ears: candidate.ears,
    status: verified ? 'under_review' : 'unknown',
    nature: 'technical',
    origin: 'inferred',
    confidence: 0.7,
    title: firstSentence(candidate.statement) || candidate.id,
    sources: candidate.sources.map((s) => ({ ...s, certainty: 'static' as const })),
    edges: [],
    review: [],
  };
}

/** Verify every candidate's citations against repoRoot and map the results. */
export function seedCandidates(candidates: SpecCandidate[], repoRoot: string): SeedReport {
  const verdicts = verifyCandidates(candidates, repoRoot);
  const { passed, total, rate } = passRate(verdicts);
  const seeded = candidates.map((candidate, i) => {
    const verified = verdicts[i].status === 'verified';
    return {
      candidate,
      verified,
      status: (verified ? 'under_review' : 'unknown') as Status,
      node: candidateToNode(candidate, verified),
    };
  });
  return { seeded, passed, total, rate };
}