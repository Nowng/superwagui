import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { parseSpecNode, StatusSchema } from "../models/index.js";
import { TYPE_DIRS } from "./store.js";
import type { SpecStore } from "./store.js";

/**
 * v1.6 B2 — skip-and-warn repair.
 *
 * The store loader (SpecStore.ensureLoaded) skips malformed spec files instead
 * of failing the whole load, recording them in `store.loadWarnings`. This
 * module turns those warnings into an actionable report and, when asked,
 * applies the *safe* autonomous repairs. Anything it cannot fix safely is
 * reported for guided (human/agent-in-the-loop) attention.
 *
 * Safe autonomous repairs (v1.8 WS6):
 *   - a spec file whose frontmatter parses but whose `id` is missing/empty,
 *     and which becomes a fully valid SpecNode once `id` is derived from the
 *     filename (req.foo.md -> req.foo).
 *   - a spec file whose `status` is a case/whitespace variant of a valid enum
 *     value (e.g. `Confirmed` -> `confirmed`, ` under_review ` -> `under_review`).
 *   - a spec file whose frontmatter string values carry trivial leading/trailing
 *     whitespace that, once trimmed, re-validates.
 * Every fix re-serializes the frontmatter and is only written after the result
 * re-validates against SpecNodeSchema.
 *
 * Everything else (missing/malformed frontmatter, a genuinely invalid or
 * missing status, schema violations normalization cannot resolve, invalid
 * derived ids) is *reported*, never silently rewritten — repair must not guess
 * intent.
 */

export type RepairIssue = {
  /** Absolute path of the malformed spec file. */
  path: string;
  /** What is wrong (human-readable). */
  problem: string;
  /** Suggested remedy. */
  suggestion: string;
  /** True when this can be repaired autonomously (safe) with --fix. */
  fixable: boolean;
};

export type RepairReport = {
  /** Number of malformed files considered (store.loadWarnings at scan time). */
  scanned: number;
  /** Every issue found, fixable or not. */
  issues: RepairIssue[];
  /** Paths actually rewritten (only populated when fix=true). */
  repaired: string[];
  /** Issues that still need manual attention after the fix pass. */
  remaining: RepairIssue[];
};

const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?/;

/** Valid `status` enum values, derived from the schema so they never drift. */
const VALID_STATUSES = new Set<string>(StatusSchema.options);

/** Derive a candidate spec id from a file name: req.foo.md -> req.foo. */
function idFromFilename(path: string): string {
  return basename(path).replace(/\.md$/, "");
}

/** Re-validate a candidate frontmatter mapping; returns true when it parses. */
function validateCandidate(obj: Record<string, unknown>): boolean {
  try {
    parseSpecNode(obj);
    return true;
  } catch {
    return false;
  }
}

/**
 * Attempt a SAFE normalization of a parsed frontmatter mapping (v1.8 WS6).
 * Returns the normalized mapping, or `null` when nothing safe changed. The
 * caller MUST re-validate the result against SpecNodeSchema before writing.
 *
 * Safe transforms only:
 *  - trim leading/trailing whitespace from top-level string values (T10);
 *  - lowercase `status` when the value is a case variant of a valid enum
 *    (T9, decision Q7: case/whitespace variants only — a genuinely invalid or
 *    missing status is never guessed).
 */
function normalizeFrontmatter(obj: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = { ...obj };
  let changed = false;

  for (const [key, value] of Object.entries(out)) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed !== value) {
        out[key] = trimmed;
        changed = true;
      }
    }
  }

  if (typeof out.status === "string") {
    const lowered = (out.status as string).toLowerCase();
    if (VALID_STATUSES.has(lowered) && lowered !== out.status) {
      out.status = lowered;
      changed = true;
    }
  }

  return changed ? out : null;
}

/**
 * Diagnose a single spec file. Returns `null` when the file is actually valid
 * (should not happen for a load warning, but guards against races).
 */
export function diagnoseSpecFile(path: string): RepairIssue | null {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch (error) {
    return {
      path,
      problem: `cannot read file: ${(error as Error).message}`,
      suggestion: "check that the file exists and is readable",
      fixable: false,
    };
  }

  const fmMatch = FRONTMATTER_RE.exec(text);
  if (!fmMatch) {
    return {
      path,
      problem: "missing YAML frontmatter",
      suggestion: `add a frontmatter block (--- \\nid: ${idFromFilename(path)}\\ntype: ...\\nstatus: ...\\n---); this is not auto-fixed`,
      fixable: false,
    };
  }

  let fm: unknown;
  try {
    fm = parseYaml(fmMatch[1]);
  } catch (error) {
    return {
      path,
      problem: `malformed YAML in frontmatter: ${(error as Error).message}`,
      suggestion: "fix the YAML syntax in the frontmatter block; this is not auto-fixed",
      fixable: false,
    };
  }

  if (fm === null || typeof fm !== "object" || Array.isArray(fm)) {
    return {
      path,
      problem: "frontmatter is not a mapping",
      suggestion: `ensure the frontmatter is a YAML mapping with at least id: ${idFromFilename(path)}; this is not auto-fixed`,
      fixable: false,
    };
  }

  const obj = fm as Record<string, unknown>;
  const idMissing =
    obj.id === undefined || obj.id === null || obj.id === "" || typeof obj.id !== "string";
  const suggestedId = idFromFilename(path);

  if (idMissing) {
    const candidate = { ...obj, id: suggestedId };
    if (validateCandidate(candidate)) {
      return {
        path,
        problem: "missing or empty `id`",
        suggestion: `set id: ${suggestedId} (derived from the file name) — safe to apply with --fix`,
        fixable: true,
      };
    }
    return {
      path,
      problem: "missing `id` and the node is still invalid after deriving one from the file name",
      suggestion: `set a valid lowercase dot-separated id (filename suggests "${suggestedId}"), then resolve the remaining schema issues; this is not auto-fixed`,
      fixable: false,
    };
  }

  // id present but the file was skipped — surface the underlying schema error.
  try {
    parseSpecNode(obj);
    return null; // genuinely valid; nothing to report
  } catch (error) {
    const normalized = normalizeFrontmatter(obj);
    if (normalized !== null && validateCandidate(normalized)) {
      return {
        path,
        problem: (error as Error).message,
        suggestion:
          "normalize the frontmatter (status case/whitespace variant and/or trimmed values) so the node re-validates — safe to apply with --fix",
        fixable: true,
      };
    }
    return {
      path,
      problem: (error as Error).message,
      suggestion: "resolve the reported schema violation in the frontmatter; this is not auto-fixed",
      fixable: false,
    };
  }
}

/**
 * Apply the safe autonomous repair to a file (missing-id derivation).
 * Returns true when the file was rewritten. Re-validates before writing so a
 * fix can never turn a file into a *different* kind of broken.
 */
function applySafeFix(path: string): boolean {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch {
    return false;
  }
  const fmMatch = FRONTMATTER_RE.exec(text);
  if (!fmMatch) return false;
  let fm: unknown;
  try {
    fm = parseYaml(fmMatch[1]);
  } catch {
    return false;
  }
  if (fm === null || typeof fm !== "object" || Array.isArray(fm)) return false;
  const obj = fm as Record<string, unknown>;
  const idMissing =
    obj.id === undefined || obj.id === null || obj.id === "" || typeof obj.id !== "string";

  let candidate: Record<string, unknown>;
  if (idMissing) {
    candidate = { ...obj, id: idFromFilename(path) };
  } else {
    // id present but the file failed to load — try a safe normalization (status
    // case/whitespace variant, trimmed values) and only proceed when the result
    // re-validates.
    const normalized = normalizeFrontmatter(obj);
    if (normalized === null) return false; // nothing safe to change
    candidate = normalized;
  }
  if (!validateCandidate(candidate)) return false; // still invalid — do not write

  const body = text.slice(fmMatch[0].length).replace(/^\n/, "");
  writeFileSync(path, `---\n${stringifyYaml(candidate)}---\n\n${body}`, "utf-8");
  return true;
}

// ── v1.8 WS3 — repair fast path (fingerprint + cache) ─────────────────────
//
// `repairSpecStore` drives its scan from `store.loadWarnings`, which forces a
// full re-parse of every spec file (SpecStore.ensureLoaded). On a store that
// has not changed since the last repair that scan is pure waste. We fingerprint
// the spec tree (path + mtime + size of every spec file, stat-only — no content
// read) and cache the resulting report under `_meta/repair-cache.json`. When the
// fingerprint and the fix mode both match we return the cached report and skip
// the rescan entirely; any file change alters the fingerprint and forces a full
// repair, so the fast path can never serve stale results.

type RepairCache = {
  fingerprint: string;
  fixMode: boolean;
  report: RepairReport;
};

function repairCachePath(specsDir: string): string {
  return join(specsDir, "_meta", "repair-cache.json");
}

function readRepairCache(specsDir: string): RepairCache | null {
  const path = repairCachePath(specsDir);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as RepairCache;
    if (
      typeof parsed?.fingerprint !== "string" ||
      typeof parsed?.fixMode !== "boolean" ||
      parsed.report === null ||
      typeof parsed.report !== "object"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null; // corrupt cache → fall through to a full repair
  }
}

function writeRepairCache(specsDir: string, cache: RepairCache): void {
  try {
    mkdirSync(join(specsDir, "_meta"), { recursive: true });
    writeFileSync(repairCachePath(specsDir), JSON.stringify(cache, null, 2), "utf8");
  } catch {
    // Caching is a pure optimization; a write failure must not break repair.
  }
}

/**
 * Stat-only fingerprint of the spec tree: the sorted (relative path, mtimeMs,
 * size) of every spec file under the type directories. Never reads file
 * content, so it is cheap; any add/edit/delete changes it and invalidates the
 * repair cache. Exported for tests.
 */
export function computeSpecFingerprint(specsDir: string): string {
  const entries: Array<[string, number, number]> = [];
  const seen = new Set<string>();
  for (const dir of Object.values(TYPE_DIRS)) {
    const abs = join(specsDir, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs)) {
      if (!name.endsWith(".md")) continue;
      const full = join(abs, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      const rel = relative(specsDir, full);
      if (seen.has(rel)) continue; // requirement + constraint share a directory
      seen.add(rel);
      entries.push([rel, st.mtimeMs, st.size]);
    }
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

/**
 * Scan the store for malformed spec files and (optionally) repair them.
 *
 * @param store an opened SpecStore (its loadWarnings drive the scan).
 * @param opts.fix when true, apply safe autonomous repairs and reload the
 *   store so subsequent reads see the fixed files.
 */
export function repairSpecStore(store: SpecStore, opts: { fix: boolean }): RepairReport {
  const specsDir = store.specsDir;
  const fingerprint = computeSpecFingerprint(specsDir);

  // Fast path: the spec tree is unchanged since the last repair with the same
  // fix mode, so the cached report is still accurate and nothing is newly
  // repaired. Skip the expensive loadWarnings rescan entirely.
  const cached = readRepairCache(specsDir);
  if (cached !== null && cached.fingerprint === fingerprint && cached.fixMode === opts.fix) {
    // Even on the fast path, `--fix` must ensure the derived index exists so the
    // doctor's "run repair --fix to build" advice holds (v1.8 WS2 consistency).
    if (opts.fix) tryRebuildIndex(store, false);
    return { ...cached.report, repaired: [] };
  }

  const warnings = [...store.loadWarnings];
  const issues: RepairIssue[] = [];
  const repaired: string[] = [];

  for (const warning of warnings) {
    const issue = diagnoseSpecFile(warning.path);
    if (issue === null) continue;
    issues.push(issue);
    if (opts.fix && issue.fixable && applySafeFix(warning.path)) {
      repaired.push(warning.path);
    }
  }

  const remaining = issues.filter((issue) => !repaired.includes(issue.path));
  const report: RepairReport = { scanned: warnings.length, issues, repaired, remaining };

  if (opts.fix && repaired.length > 0) {
    store.reload();
    // Forced rebuild: the fix pass changed files, so any pre-existing index is
    // stale and must be refreshed from the reloaded entries.
    tryRebuildIndex(store, true);
    // The fix pass changed files, so the fingerprint computed up front is now
    // stale. Re-fingerprint and re-scan the *post-fix* tree so the cache we
    // write reflects the current state; the next run on an unchanged store then
    // hits the fast path instead of rescanning.
    const postFingerprint = computeSpecFingerprint(specsDir);
    const postWarnings = [...store.loadWarnings];
    const postIssues: RepairIssue[] = [];
    for (const warning of postWarnings) {
      const issue = diagnoseSpecFile(warning.path);
      if (issue === null) continue;
      postIssues.push(issue);
    }
    writeRepairCache(specsDir, {
      fingerprint: postFingerprint,
      fixMode: opts.fix,
      report: { scanned: postWarnings.length, issues: postIssues, repaired: [], remaining: postIssues },
    });
  } else {
    // Clean store (or a non-fix scan): when `--fix` is set and the index is
    // missing or stale, build it here so the doctor's advice is accurate even
    // when there was nothing to repair (v1.8 WS2 / repair-index consistency).
    if (opts.fix) tryRebuildIndex(store, false);
    writeRepairCache(specsDir, { fingerprint, fixMode: opts.fix, report });
  }

  return report;
}

/**
 * Rebuild the derived SQLite index after a `repair --fix` pass so the doctor's
 * "run repair --fix to build" advice is accurate even on a clean store.
 * Best-effort: when better-sqlite3 is not loadable in this environment (e.g. the
 * esbuild bundle keeps it external and the repo root does not hoist it),
 * {@link SpecStore.rebuildIndex} throws — we swallow that and leave the store on
 * the file-scan fallback rather than failing the whole repair. `force` bypasses
 * the already-loaded check for the case where files changed under an index.
 */
function tryRebuildIndex(store: SpecStore, force: boolean): void {
  if (!force && store.indexState?.state === "loaded") return;
  try {
    store.rebuildIndex();
  } catch {
    // Index build unavailable here; the file-scan fallback still serves reads.
  }
}