import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverProjectRoot } from '@superwagui/orchestration';

// v1.2 WS3: walk-up discovery of the project root — the nearest ancestor
// directory containing `.superwagui/` wins; with no marker anywhere the
// resolved startDir is returned (fresh-IDLE behavior preserved).

const created: string[] = [];
const tempRoot = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
};

afterEach(() => {
  while (created.length) {
    const dir = created.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('discoverProjectRoot (v1-2.ws3)', () => {
  it('returns the nearest ancestor containing .superwagui/', () => {
    const repo = tempRoot('spwg-discover-');
    mkdirSync(join(repo, '.superwagui'), { recursive: true });
    writeFileSync(join(repo, '.superwagui', 'session.json'), JSON.stringify({ state: 'IDLE', ctx: {} }));
    const nested = join(repo, 'src', 'deep', 'dir');
    mkdirSync(nested, { recursive: true });
    expect(existsSync(nested)).toBe(true);
    expect(discoverProjectRoot(nested)).toBe(repo);
  });

  it('returns startDir itself when it carries the marker', () => {
    const repo = tempRoot('spwg-discover-');
    mkdirSync(join(repo, '.superwagui'), { recursive: true });
    expect(discoverProjectRoot(repo)).toBe(repo);
    expect(discoverProjectRoot(join(repo, '.superwagui'))).toBe(repo);
  });

  it('nearest marker beats an ancestor marker (monorepo sub-package)', () => {
    const repo = tempRoot('spwg-discover-');
    mkdirSync(join(repo, '.superwagui'), { recursive: true });
    const sub = join(repo, 'sub');
    mkdirSync(join(sub, '.superwagui'), { recursive: true });
    const deep = join(sub, 'packages', 'thing');
    mkdirSync(deep, { recursive: true });
    expect(discoverProjectRoot(deep)).toBe(sub);
  });

  it('falls back to the resolved startDir when no marker exists anywhere', () => {
    const bare = tempRoot('spwg-discover-bare-');
    // Walk-up must terminate at the filesystem root without finding a marker.
    expect(dirname(bare)).toBeTruthy();
    expect(discoverProjectRoot(bare)).toBe(resolve(bare));
    expect(discoverProjectRoot(join(bare, 'no', 'such', 'dir'))).toBe(resolve(join(bare, 'no', 'such', 'dir')));
  });
});