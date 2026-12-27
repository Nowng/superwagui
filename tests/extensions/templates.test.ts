import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Phase 7 T4: template validity for the Claude Code / Cursor integrations.
// Per docs/specs/12-MULTI-HARNESS.md §12.3 these are templates, not e2e
// tested here — we only assert files exist, JSON is valid, and the hook
// script emits a legal bootstrap.
const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');

describe('claude-code templates', () => {
  const ccDir = resolve(repoRoot, 'extensions/claude-code');

  it('settings template is valid JSON with a SessionStart hook', () => {
    const settings = JSON.parse(readFileSync(resolve(ccDir, 'settings.template.json'), 'utf8'));
    expect(settings.hooks.SessionStart).toBeDefined();
    const command = settings.hooks.SessionStart[0].hooks[0].command as string;
    expect(command).toContain('session-start.mjs');
    expect(command).toContain('${CLAUDE_PROJECT_DIR}');
  });

  it('session-start.mjs prints the bootstrap and exits 0', () => {
    const out = execFileSync(process.execPath, [resolve(ccDir, 'session-start.mjs')], {
      encoding: 'utf8',
      env: { ...process.env, SUPERWAGUI_ROOT: repoRoot },
    });
    expect(out).toContain('superwagui:using-superwagui bootstrap');
    // The bootstrap body is the spwg-using-superwagui skill content.
    expect(out).toContain('spwg');
  });

  it('session-start.mjs never blocks on a missing bootstrap', () => {
    const out = execFileSync(process.execPath, [resolve(ccDir, 'session-start.mjs')], {
      encoding: 'utf8',
      env: { ...process.env, SUPERWAGUI_ROOT: resolve(repoRoot, 'no-such-root') },
    });
    expect(out).toContain('warning');
  });
});

describe('cursor templates', () => {
  const cursorDir = resolve(repoRoot, 'extensions/cursor');

  it('rules template exists with alwaysApply frontmatter', () => {
    const rules = readFileSync(resolve(cursorDir, 'superwagui-rules.mdc'), 'utf8');
    expect(rules.startsWith('---')).toBe(true);
    expect(rules).toContain('alwaysApply: true');
    expect(rules).toContain('superwagui');
  });

  it('mcp template is valid JSON pointing at the spec-mcp bin', () => {
    const mcp = JSON.parse(readFileSync(resolve(cursorDir, 'mcp.template.json'), 'utf8'));
    expect(mcp.mcpServers.superwagui).toBeDefined();
    expect(mcp.mcpServers.superwagui.args[0]).toContain('packages/spec-mcp/dist/index.js');
    // The referenced file is the built bin — it must exist after a build.
    expect(existsSync(resolve(repoRoot, 'packages/spec-mcp/package.json'))).toBe(true);
  });
});

describe('multi-harness spec doc', () => {
  it('docs/specs/12-MULTI-HARNESS.md exists with the support matrix', () => {
    const doc = readFileSync(resolve(repoRoot, 'docs/specs/12-MULTI-HARNESS.md'), 'utf8');
    expect(doc).toContain('pi');
    expect(doc).toContain('Claude Code');
    expect(doc).toContain('Cursor');
    expect(doc).toContain('template');
  });
});