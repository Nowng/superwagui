import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { FactNode } from "../models/index.js";
import { extractFacts, languagesForFile } from "./languages.js";

export type ScanOptions = {
  repoRoot: string;
  outPath?: string;
  incremental?: boolean;
  excludeDirs?: string[];
};

export type ScanResult = {
  fileCount: number;
  factCount: number;
  byLanguage: Record<string, number>;
  byKind: Record<string, number>;
  /** Extension → count of files skipped because no language is registered for them. */
  skipped: Record<string, number>;
  cached: number;
  outPath: string;
};

export type FactsFile = { generatedAt: string; fileCount: number; facts: FactNode[] };

type CacheEntry = { sha256: string; facts: FactNode[] };

// `.wagui` is a foreign-legacy exclusion: leftover wagui installations must
// not be scanned as superwagui sources (superwagui's own state dir is `.superwagui`).
export const DEFAULT_EXCLUDES = [".git", "node_modules", "dist", "build", "specs", "facts", ".wagui", ".superwagui"];

/** Current default facts location (W-8): `<repo>/.superwagui/facts.json`. */
export function defaultFactsPath(repoRoot: string): string {
  return join(repoRoot, ".superwagui", "facts.json");
}

/** Legacy facts location (pre-W-8): `<repo>/facts/facts.json`. */
export function legacyFactsPath(repoRoot: string): string {
  return join(repoRoot, "facts", "facts.json");
}

/**
 * v1.1 WS0: migration hint for readers. Returns a human-readable hint when
 * ONLY the legacy facts file exists (the current default is missing), telling
 * the caller to run the given scan suggestion. The legacy file is never read
 * or moved by the hint itself. Returns null when the current default exists
 * or no legacy file is present.
 */
export function factsMigrationHint(repoRoot: string, scanSuggestion: string): string | null {
  if (existsSync(defaultFactsPath(repoRoot))) return null;
  if (!existsSync(legacyFactsPath(repoRoot))) return null;
  return `legacy facts/facts.json found but .superwagui/facts.json is missing — run ${scanSuggestion} to migrate (the legacy file is left in place)`;
}

function toPosix(path: string): string {
  return path.split("\\").join("/");
}

function collectFiles(dir: string, repoRoot: string, excludes: Set<string>, acc: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (excludes.has(entry.name)) continue;
      collectFiles(join(dir, entry.name), repoRoot, excludes, acc);
    } else if (entry.isFile()) {
      acc.push(relative(repoRoot, join(dir, entry.name)).split("\\").join("/"));
    }
  }
}

function sha256OfFile(absPath: string): string {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex");
}

function loadCache(cachePath: string): Record<string, CacheEntry> {
  if (!existsSync(cachePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf-8")) as Record<string, CacheEntry>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** True when fileName resolves to a registered language; also used by callers
 *  that need to decide whether a file is scannable source. */
export function isSupportedSource(fileName: string): boolean {
  return languagesForFile(fileName) !== undefined;
}

/**
 * True when `dir` contains at least one file that resolves to a registered
 * language (walking with DEFAULT_EXCLUDES). Used to guard auto-scans against
 * non-code roots (docs dirs, empty stores, typos).
 */
export function looksLikeCodeRoot(dir: string): boolean {
  if (!existsSync(dir)) return false;
  const excludes = new Set(DEFAULT_EXCLUDES);
  const rels: string[] = [];
  collectFiles(dir, dir, excludes, rels);
  return rels.some(isSupportedSource);
}

/** Newest mtime among scannable source files under root (DEFAULT_EXCLUDES
 *  walk), or 0 when there are none. Unreadable files are ignored. */
export function newestSourceMtime(root: string): number {
  const excludes = new Set(DEFAULT_EXCLUDES);
  let newest = 0;
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!excludes.has(entry.name)) stack.push(full);
      } else if (entry.isFile() && isSupportedSource(entry.name)) {
        try {
          newest = Math.max(newest, statSync(full).mtimeMs);
        } catch {
          // unreadable file — ignore for staleness purposes
        }
      }
    }
  }
  return newest;
}

/** True when factsPath is missing, or older than the newest scannable source
 *  file under repoRoot. Callers use this to decide between serving facts as-is
 *  and running an incremental rescan first (B-3). */
export function factsAreStale(repoRoot: string, factsPath: string): boolean {
  if (!existsSync(factsPath)) return true;
  try {
    return newestSourceMtime(repoRoot) > statSync(factsPath).mtimeMs;
  } catch {
    return false;
  }
}

/**
 * Walk the repository, extract facts for every registered language, and
 * write the facts file. With `incremental: true`, unchanged files (full-file
 * SHA-256 match) reuse cached facts from `.scan-cache.json`.
 */
export function scanRepo(opts: ScanOptions): ScanResult {
  const { repoRoot, incremental = false, excludeDirs = [] } = opts;
  const outPath = opts.outPath ?? defaultFactsPath(repoRoot);
  const excludes = new Set([...DEFAULT_EXCLUDES, ...excludeDirs]);
  const cachePath = join(dirname(outPath), ".scan-cache.json");
  const cache = loadCache(cachePath);
  const nextCache: Record<string, CacheEntry> = {};

  const relPaths: string[] = [];
  collectFiles(repoRoot, repoRoot, excludes, relPaths);
  relPaths.sort();

  const facts: FactNode[] = [];
  const byLanguage: Record<string, number> = {};
  const byKind: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  let fileCount = 0;
  let cached = 0;

  for (const rel of relPaths) {
    const spec = languagesForFile(rel);
    if (!spec) {
      // Self-report unsupported files so a scan of an unexpected language
      // tree is visible instead of a silent zero-fact result.
      // Extensionless files (LICENSE, Makefile) are ignored on purpose.
      const dot = rel.lastIndexOf(".");
      if (dot > 0) {
        const ext = rel.slice(dot);
        skipped[ext] = (skipped[ext] ?? 0) + 1;
      }
      continue;
    }
    fileCount += 1;
    const absPath = join(repoRoot, rel);
    let fileFacts: FactNode[];
    if (incremental) {
      const sha = sha256OfFile(absPath);
      const hit = cache[rel];
      if (hit && hit.sha256 === sha) {
        fileFacts = hit.facts;
        cached += 1;
      } else {
        fileFacts = extractFacts(absPath, repoRoot, spec);
      }
      nextCache[rel] = { sha256: sha256OfFile(absPath), facts: fileFacts };
    } else {
      fileFacts = extractFacts(absPath, repoRoot, spec);
    }
    for (const fact of fileFacts) {
      byLanguage[spec.id] = (byLanguage[spec.id] ?? 0) + 1;
      byKind[fact.kind] = (byKind[fact.kind] ?? 0) + 1;
    }
    facts.push(...fileFacts);
  }

  mkdirSync(dirname(outPath), { recursive: true });
  const payload: FactsFile = { generatedAt: new Date().toISOString(), fileCount, facts };
  writeFileSync(outPath, JSON.stringify(payload, null, 2));
  writeFileSync(cachePath, JSON.stringify(nextCache));

  return { fileCount, factCount: facts.length, byLanguage, byKind, skipped, cached, outPath };
}

/** Read a facts file; throws a clear message on missing or invalid content. */
export function loadFacts(outPath: string): FactsFile {
  if (!existsSync(outPath)) {
    throw new Error(`facts file not found: ${outPath}; run swg_scan(root=...) or pass factsPath`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(outPath, "utf-8"));
  } catch {
    throw new Error(`invalid facts file (not valid JSON): ${outPath}`);
  }
  const file = parsed as Partial<FactsFile>;
  if (!file || typeof file !== "object" || !Array.isArray(file.facts) || typeof file.fileCount !== "number") {
    throw new Error(`invalid facts file (missing generatedAt/fileCount/facts): ${outPath}`);
  }
  return file as FactsFile;
}