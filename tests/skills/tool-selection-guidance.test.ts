import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');
const skill = (name: string) =>
  readFileSync(resolve(repoRoot, 'packages/skills', name, 'SKILL.md'), 'utf8');

describe('WS5 — query vs search selection guidance', () => {
  it('sw-using-superwagui gives the selection rule', () => {
    const content = skill('sw-using-superwagui');
    expect(content).toMatch(/swg_spec_query/);
    expect(content).toMatch(/swg_spec_search/);
    expect(content).toMatch(/structured/i);
    expect(content).toMatch(/full-text/i);
  });

  it('sw-bind-design-to-specs distinguishes read-back tools', () => {
    const content = skill('sw-bind-design-to-specs');
    expect(content).toMatch(/swg_spec_query/);
    expect(content).toMatch(/swg_spec_search/);
  });

  it('sw-reverse mentions both tools for discovery vs rework-pool listing', () => {
    const content = skill('sw-reverse');
    expect(content).toMatch(/swg_spec_query/);
    expect(content).toMatch(/swg_spec_search/);
  });
});