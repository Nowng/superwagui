#!/usr/bin/env node
// Version consistency check (v1.6 V1): every package.json `version` must equal
// the semver form of SUPERWAGUI_VERSION in packages/core/src/version.ts.
// Run via `pnpm version:check`; wired into CI/pre-commit to prevent the WS7
// drift (a hardcoded MCP version surviving a version unification).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Read SUPERWAGUI_VERSION straight from the source of truth (no build needed).
const versionSrc = readFileSync(join(root, 'packages/core/src/version.ts'), 'utf8');
const match = /export const SUPERWAGUI_VERSION\s*=\s*'([^']+)'/.exec(versionSrc);
if (!match) {
  console.error('version check failed: could not read SUPERWAGUI_VERSION from packages/core/src/version.ts');
  process.exit(1);
}
const expected = `${match[1]}.0`;

const packages = [
  'package.json',
  'packages/core/package.json',
  'packages/spec-core/package.json',
  'packages/app-service/package.json',
  'packages/orchestration/package.json',
  'packages/spec-mcp/package.json',
];

let bad = 0;
for (const rel of packages) {
  const pkg = JSON.parse(readFileSync(join(root, rel), 'utf8'));
  if (pkg.version !== expected) {
    console.error(`version mismatch: ${rel} has "${pkg.version}", expected "${expected}"`);
    bad++;
  }
}
if (bad > 0) {
  console.error(`\nversion:check failed — ${bad} package(s) out of sync with SUPERWAGUI_VERSION=${match[1]}`);
  process.exit(1);
}
console.log(`version:check ok — all ${packages.length} packages at ${expected} (SUPERWAGUI_VERSION=${match[1]})`);