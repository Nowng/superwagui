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

/**
 * A directory-grouped coverage bucket (v1.8 WS4/T7). Grouping key is the
 * top-level path segment (Q6: directory/top-segment, NOT file basename) so the
 * ranked priority list stays meaningful on large trees — basename keying
 * yields thousands of single-file "modules" plus cross-directory collisions.
 * `uncovered` drives the ranking; `coverage` is covered/total in [0,1].
 */
export type CoverageDirectory = {
  dir: string;
  covered: number;
  total: number;
  uncovered: number;
  coverage: number;
};

export type CoverageReport = {
  denominator: number;
  covered: number;
  gaps: CoverageGap[];
  /**
   * Per-file-basename covered/total buckets. Retained unchanged (basename)
   * for backward compatibility; the `--module` filter also matches basename.
   * The actionable directory-grouped priority view is `ranking` (v1.8 WS4).
   */
  byModule: Record<string, CoverageModule>;
  /**
   * Directory-grouped buckets (top-segment) sorted worst-first: by `uncovered`
   * desc, then `total` desc, then `dir` asc. This is the "which modules to
   * spec first" priority list (v1.8 WS4/T7); the CLI slices top-N via --limit.
   */
  ranking: CoverageDirectory[];
  /**
   * Bounded preview of orphaned (uncited) definitions — the first
   * {@link ORPHAN_CAP} of `gaps`. The full list stays in `gaps`; the CLI
   * `--all` escape prints every orphan (v1.8 WS4/T8).
   */
  orphans: CoverageGap[];
  /** Total orphaned (uncited) definitions; may exceed `orphans.length` (capped). */
  totalOrphans: number;
  /** Set when a systematic root/sourceRoot path mismatch is suspected. */
  warning?: string;
};

const topSegment = (p: string): string => p.split("/")[0];

/**
 * Orphan-preview cap (v1.8 WS4/T8): bounds the `orphans` field so a large
 * tree never emits an unusable wall of entries from the report itself. The
 * complete list remains in `gaps` / `totalOrphans`; `spwg coverage --all`
 * prints every orphan.
 */
export const ORPHAN_CAP = 50;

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
  // Directory-grouped accumulation (v1.8 WS4/Q6): group by top-segment so the
  // ranked priority list is meaningful on large trees. `byModule` stays
  // basename-keyed for backward compatibility (and the --module filter).
  const dirAcc = new Map<string, { covered: number; total: number }>();

  for (const f of denominatorFacts) {
    const base = path.basename(f.file);
    const bucket = (byModule[base] ??= { covered: 0, total: 0 });
    bucket.total++;
    const dir = topSegment(f.file);
    let dacc = dirAcc.get(dir);
    if (dacc === undefined) {
      dacc = { covered: 0, total: 0 };
      dirAcc.set(dir, dacc);
    }
    dacc.total++;
    const key = `${f.file}:${f.startLine}-${f.endLine}`;
    if (cited.has(key)) {
      bucket.covered++;
      dacc.covered++;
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

  const ranking: CoverageDirectory[] = [...dirAcc.entries()]
    .map(([dir, { covered, total }]) => ({
      dir,
      covered,
      total,
      uncovered: total - covered,
      coverage: total === 0 ? 1 : covered / total,
    }))
    .sort(
      (a, b) =>
        b.uncovered - a.uncovered || b.total - a.total || a.dir.localeCompare(b.dir),
    );

  return {
    denominator: denominatorFacts.length,
    covered: denominatorFacts.length - gaps.length,
    gaps,
    byModule,
    ranking,
    orphans: gaps.slice(0, ORPHAN_CAP),
    totalOrphans: gaps.length,
  };
}