import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { parseSpecNode } from "../models/index.js";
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
 * Safe autonomous repair (currently the only one):
 *   - a spec file whose frontmatter parses but whose `id` is missing/empty,
 *     and which becomes a fully valid SpecNode once `id` is derived from the
 *     filename (req.foo.md -> req.foo). The fix re-serializes the frontmatter
 *     and is only written after the result re-validates against SpecNodeSchema.
 *
 * Everything else (missing/malformed frontmatter, schema violations beyond a
 * missing id, invalid derived ids) is *reported*, never silently rewritten.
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

/** Derive a candidate spec id from a file name: req.foo.md -> req.foo. */
function idFromFilename(path: string): string {
  return basename(path).replace(/\.md$/, "");
}

/** Re-validate a candidate frontmatter mapping; returns the parsed id or null. */
function validateCandidate(obj: Record<string, unknown>): boolean {
  try {
    parseSpecNode(obj);
    return true;
  } catch {
    return false;
  }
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
  if (!idMissing) return false; // only the missing-id case is auto-fixed
  obj.id = idFromFilename(path);
  if (!validateCandidate(obj)) return false; // derived id still invalid — do not write
  const body = text.slice(fmMatch[0].length).replace(/^\n/, "");
  writeFileSync(path, `---\n${stringifyYaml(obj)}---\n\n${body}`, "utf-8");
  return true;
}

/**
 * Scan the store for malformed spec files and (optionally) repair them.
 *
 * @param store an opened SpecStore (its loadWarnings drive the scan).
 * @param opts.fix when true, apply safe autonomous repairs and reload the
 *   store so subsequent reads see the fixed files.
 */
export function repairSpecStore(store: SpecStore, opts: { fix: boolean }): RepairReport {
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

  if (opts.fix && repaired.length > 0) {
    store.reload();
    store.rebuildIndex();
  }

  const remaining = issues.filter((issue) => !repaired.includes(issue.path));
  return { scanned: warnings.length, issues, repaired, remaining };
}