import { existsSync } from "node:fs";
import { join } from "node:path";
import { computeDigest } from "./digest.js";
import type { FactNode, Source } from "../models/index.js";

export type DriftItem = {
  specId: string;
  path: string;
  kind: "changed" | "moved" | "missing";
  oldRange: [number, number];
  newRange?: [number, number];
  oldDigest?: string;
  newDigest?: string;
};

export type DriftReport = {
  clean: number;
  unverifiableIds: string[];
  drift: DriftItem[];
  /** Set when an all-missing result is likely a systematic root/sourceRoot mismatch. */
  warning?: string;
};

export function checkDrift(
  nodes: Array<{ id: string; sources: Source[] }>,
  facts: FactNode[],
  repoRoot: string,
): DriftReport {
  const factsByFile = new Map<string, FactNode[]>();
  for (const f of facts) {
    const list = factsByFile.get(f.file);
    if (list) list.push(f);
    else factsByFile.set(f.file, [f]);
  }

  let clean = 0;
  const unverifiableIds: string[] = [];
  const drift: DriftItem[] = [];

  for (const node of nodes) {
    for (const s of node.sources) {
      if (!s.digest) {
        if (!unverifiableIds.includes(node.id)) unverifiableIds.push(node.id);
        continue;
      }
      const abs = join(repoRoot, s.path);
      if (!existsSync(abs)) {
        drift.push({ specId: node.id, path: s.path, kind: "missing", oldRange: [s.startLine, s.endLine], oldDigest: s.digest });
        continue;
      }
      const fileFacts = factsByFile.get(s.path) ?? [];
      // Digest-match first: if the cited content still exists somewhere in the file,
      // it moved (or is unchanged); only fall back to range matching when the
      // digest is gone. (Ruling: plan step order exact-range-first contradicted
      // the moved test, which carries an exact-range fact with a different digest.)
      // F6: when the same digest occurs multiple times in one file, prefer the
      // fact whose range matches the citation exactly; otherwise the first hit.
      const sameDigest = fileFacts.filter((f) => f.digest === s.digest);
      const digestMatch =
        sameDigest.find((f) => f.startLine === s.startLine && f.endLine === s.endLine) ?? sameDigest[0];
      if (digestMatch) {
        if (digestMatch.startLine === s.startLine && digestMatch.endLine === s.endLine) {
          clean++;
        } else {
          drift.push({
            specId: node.id, path: s.path, kind: "moved",
            oldRange: [s.startLine, s.endLine], newRange: [digestMatch.startLine, digestMatch.endLine],
            oldDigest: s.digest,
          });
        }
        continue;
      }
      const exact = fileFacts.find((f) => f.startLine === s.startLine && f.endLine === s.endLine);
      if (exact) {
        drift.push({
          specId: node.id, path: s.path, kind: "changed",
          oldRange: [s.startLine, s.endLine], newDigest: exact.digest, oldDigest: s.digest,
        });
        continue;
      }
      const overlapping = fileFacts.find((f) => f.startLine <= s.endLine && s.startLine <= f.endLine);
      if (overlapping) {
        drift.push({
          specId: node.id, path: s.path, kind: "changed",
          oldRange: [s.startLine, s.endLine], newRange: [overlapping.startLine, overlapping.endLine],
          newDigest: overlapping.digest, oldDigest: s.digest,
        });
        continue;
      }
      // B-1: no fact covers this range (e.g. constants/config lines are not
      // indexed as facts). Fall back to the citations-gate logic: re-read the
      // cited range and recompute its digest. (Callers gate on
      // factsAreStale first — B-3 — so digests compare against current code.)
      //   match         -> clean (content intact, just not fact-indexed)
      //   mismatch      -> changed (content at the range differs)
      //   out of bounds -> missing (the cited range no longer exists)
      // A file that does not exist is already reported missing above.
      let actual: string;
      try {
        actual = computeDigest(abs, s.startLine, s.endLine);
      } catch (err) {
        if (err instanceof RangeError) {
          drift.push({ specId: node.id, path: s.path, kind: "missing", oldRange: [s.startLine, s.endLine], oldDigest: s.digest });
          continue;
        }
        throw err;
      }
      if (actual === s.digest) {
        clean++;
      } else {
        drift.push({
          specId: node.id, path: s.path, kind: "changed",
          oldRange: [s.startLine, s.endLine], newDigest: actual, oldDigest: s.digest,
        });
      }
    }
  }

  return { clean, unverifiableIds, drift };
}