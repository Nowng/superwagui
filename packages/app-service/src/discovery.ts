// v1.2 WS3: walk-up discovery of the superwagui project root. One convention,
// enforced in one place: the project root is the directory containing
// `.superwagui/`; every surface (CLI session loading, default store
// resolution) finds it the same way instead of each recomputing paths.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** The marker directory whose presence identifies a superwagui project root. */
export const PROJECT_MARKER = '.superwagui';

/**
 * Walk up from `startDir` (default: the current working directory) looking for
 * a directory containing `.superwagui/`; the nearest wins. When none is found,
 * `startDir` itself is returned — a fresh IDLE session is created there,
 * preserving the old cwd behavior.
 *
 * Monorepo caveat (intended, per the v1.2 design): a subproject without its
 * own `.superwagui/` inherits the nearest ancestor's.
 */
export function discoverProjectRoot(startDir: string = process.cwd()): string {
  const start = resolve(startDir);
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, PROJECT_MARKER))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

/**
 * The nearest directory containing `.superwagui/`, walking up from `startDir`
 * (inclusive). Unlike `discoverProjectRoot`, returns `null` when no ancestor
 * has the marker — callers that must distinguish "this path IS a project
 * root" / "an ancestor IS" / "nothing IS" need all three answers
 * (cli.store-root.fail-fast).
 */
export function findMarkerAncestor(startDir: string): string | null {
  let dir = resolve(startDir);
  if (existsSync(join(dir, PROJECT_MARKER))) return dir;
  for (;;) {
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
    if (existsSync(join(dir, PROJECT_MARKER))) return dir;
  }
}