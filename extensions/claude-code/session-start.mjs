#!/usr/bin/env node
// superwagui SessionStart hook for Claude Code (template — see
// docs/specs/12-MULTI-HARNESS.md §12.2). Prints the superwagui bootstrap
// (spwg-using-superwagui SKILL.md, frontmatter stripped) to stdout; Claude Code
// injects SessionStart stdout into the session context.
//
// Repo root resolution: SUPERWAGUI_ROOT env override, else derived from this
// script's location (extensions/claude-code/ -> repo root). Never exits
// non-zero: a missing bootstrap must not block session start.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = process.env.SUPERWAGUI_ROOT
  ? resolve(process.env.SUPERWAGUI_ROOT)
  : resolve(scriptDir, '../..');

const skillPath = resolve(repoRoot, 'packages/skills/spwg-using-superwagui/SKILL.md');
const MARKER = 'superwagui:using-superwagui bootstrap';

function stripFrontmatter(text) {
  const match = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  return match ? text.slice(match[0].length) : text;
}

try {
  if (!existsSync(skillPath)) {
    process.stdout.write(`[${MARKER}] warning: bootstrap skill not found at ${skillPath}\n`);
  } else {
    const body = stripFrontmatter(readFileSync(skillPath, 'utf8')).trim();
    process.stdout.write(`[${MARKER}]\n${body}\n`);
  }
} catch (error) {
  // Hook contract: never block the session on our own failure.
  process.stdout.write(`[${MARKER}] warning: ${(error && error.message) || error}\n`);
}