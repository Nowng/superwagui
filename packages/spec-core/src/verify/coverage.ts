import path from "node:path";
import type { FactNode, Source } from "../models/index.js";

export type DefinitionKind = "function" | "macro" | "class";
// "block" is included alongside "class": older extractor runs map class→block
// (CAPTURE_KIND backward compat), so old facts files keep coverage visibility.
const DEFINITION_KINDS: ReadonlySet<string> = new Set(["function", "macro", "class", "block"]);

export type CoverageGap = {
  path: string;
  kind: DefinitionKind;
  name: string;
  startLine: number;
  endLine: number;
};

export type CoverageModule = { covered: number; total: number };

export type CoverageReport = {
  denominator: number;
  covered: number;
  gaps: CoverageGap[];
  byModule: Record<string, CoverageModule>;
  /** Set when a systematic root/sourceRoot path mismatch is suspected. */
  warning?: string;
};

const topSegment = (p: string): string => p.split("/")[0];

/**
 * Detect a systematic root/sourceRoot mismatch between fact file paths and
 * citation paths: when every citation path carries a leading directory no
 * fact-file path carries (or vice versa), the two path spaces are disjoint
 * and coverage/drift results are meaningless. Returns a human-readable
 * description, or null when paths agree or overlap partially.
 */
export function checkSourcePathPrefix(factFiles: string[], citationPaths: string[]): string | null {
  if (factFiles.length === 0 || citationPaths.length === 0) return null;
  const factTops = new Set(factFiles.map(topSegment));
  const citeTops = new Set(citationPaths.map(topSegment));
  const citeForeign = citationPaths.every((c) => !factTops.has(topSegment(c)));
  const factForeign = factFiles.every((f) => !citeTops.has(topSegment(f)));
  if (!citeForeign && !factForeign) return null;
  if (citeForeign && !factForeign) {
    return `all citation paths start with a directory no fact-file path carries (${[...citeTops].join(", ")}) — possible root/sourceRoot mismatch; citations look prefixed relative to the scan root`;
  }
  if (factForeign && !citeForeign) {
    return `all fact-file paths start with a directory no citation path carries (${[...factTops].join(", ")}) — possible root/sourceRoot mismatch; the scan root looks prefixed relative to the citations`;
  }
  return `fact-file paths and citation paths share no common top-level directory — possible root/sourceRoot mismatch`;
}

export function computeCoverage(
  facts: FactNode[],
  nodes: Array<{ id: string; sources: Source[] }>,
  opts?: { module?: string; kind?: DefinitionKind },
): CoverageReport {
  const cited = new Set<string>();
  for (const node of nodes) {
    for (const s of node.sources) {
      cited.add(`${s.path}:${s.startLine}-${s.endLine}`);
    }
  }

  const denominatorFacts = facts.filter((f) => {
    if (!DEFINITION_KINDS.has(f.kind)) return false;
    if (opts?.kind && f.kind !== opts.kind) return false;
    if (opts?.module && path.basename(f.file) !== opts.module) return false;
    return true;
  });

  const gaps: CoverageGap[] = [];
  const byModule: Record<string, CoverageModule> = {};

  for (const f of denominatorFacts) {
    const mod = path.basename(f.file);
    const bucket = (byModule[mod] ??= { covered: 0, total: 0 });
    bucket.total++;
    const key = `${f.file}:${f.startLine}-${f.endLine}`;
    if (cited.has(key)) {
      bucket.covered++;
    } else {
      gaps.push({
        path: f.file,
        kind: f.kind as DefinitionKind,
        name: f.name,
        startLine: f.startLine,
        endLine: f.endLine,
      });
    }
  }

  return {
    denominator: denominatorFacts.length,
    covered: denominatorFacts.length - gaps.length,
    gaps,
    byModule,
  };
}