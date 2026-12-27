// v1.1 WS1/T5: SpecService — the shared spec-store + facts + verify-gate
// layer every surface calls into. Tests pin the store-op passthroughs, the
// W-9 facts resolution (explicit path wins; default under the source root),
// the WS0 legacy migration hint, the B-3 stale auto-rescan + non-code-root
// guard, and the three verify gate outcomes (exact detail strings).
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SpecNodeSchema,
  SpecStore,
  SpecStoreError,
  computeDigest,
  defaultFactsPath,
  type SpecNode,
} from '@superwagui/spec-core';
import { SpecService } from '@superwagui/app-service';
import { describe, expect, it } from 'vitest';

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'spwg-specsvc-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeCodeRoot(dir: string): string {
  const codeRoot = join(dir, 'code');
  mkdirSync(codeRoot, { recursive: true });
  writeFileSync(
    join(codeRoot, 'alpha.ts'),
    'export function alpha(): number {\n  return 1;\n}\n',
    'utf8',
  );
  return codeRoot;
}

function makeStore(dir: string, codeRoot: string): SpecStore {
  const storeDir = join(dir, 'store');
  mkdirSync(join(storeDir, '.superwagui', 'specs'), { recursive: true });
  return SpecStore.open(storeDir, { sourceRoot: codeRoot });
}

function spec(id: string, over: Partial<SpecNode> = {}): SpecNode {
  return SpecNodeSchema.parse({
    id,
    type: 'requirement',
    ears: null,
    status: 'generated',
    nature: 'technical',
    origin: 'explicit',
    confidence: 0.9,
    title: `the ${id} requirement`,
    sources: [],
    edges: [],
    review: [],
    ...over,
  });
}

function verifiedSource(codeRoot: string) {
  return [
    {
      path: 'alpha.ts',
      startLine: 1,
      // The scanner extracts the whole function incl. the closing brace
      // (lines 1-3) — cite the same range so drift sees no change.
      endLine: 3,
      digest: computeDigest(join(codeRoot, 'alpha.ts'), 1, 3),
      certainty: 'static' as const,
    },
  ];
}

/** Busy wait — keeps the staleness test portable (no sleep binary needed). */
function sleepMs(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    /* spin */
  }
}

describe('SpecService — store operations', () => {
  it('upserts (idempotent), gets, lists, nodes, and counts specs', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      expect(service.upsert(spec('req.a')).created).toBe(true);
      expect(service.upsert(spec('req.a')).created).toBe(false);
      expect(service.get('req.a')?.id).toBe('req.a');
      expect(service.nodes().map((n) => n.id)).toEqual(['req.a']);
      expect(service.counts().total).toBe(1);
      expect(service.list().map((f) => f.node.id)).toEqual(['req.a']);
    });
  });

  it('query and search pass through to the store', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      service.upsert(spec('req.alpha', { title: 'alpha login flow' }));
      service.upsert(spec('req.beta', { title: 'beta export flow' }));
      expect(service.query()).toHaveLength(2);
      expect(service.search('alpha').map((n) => n.id)).toContain('req.alpha');
    });
  });

  it('confirm accepts an under_review spec with verified sources; reject bounces to unknown', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      const sources = verifiedSource(codeRoot);
      service.upsert(spec('req.a', { status: 'under_review', sources }));
      service.upsert(spec('req.b', { status: 'under_review', sources }));
      expect(service.confirm('req.a', { by: 'rev', note: 'ok' }).status).toBe('confirmed');
      expect(service.reject('req.b', { by: 'rev', note: 'no' }).status).toBe('unknown');
    });
  });

  it('confirm on a generated spec is rejected (illegal transition)', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      service.upsert(spec('req.a'));
      expect(() => service.confirm('req.a')).toThrow(SpecStoreError);
      expect(() => service.confirm('req.a')).toThrow(/transition rejected/);
    });
  });

  it('links, unlinks, and notes a spec', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      service.upsert(spec('req.a'));
      service.upsert(spec('req.b'));
      service.link('req.a', { type: 'related_to', to: 'req.b' });
      expect(service.get('req.a')?.edges).toEqual([{ type: 'related_to', to: 'req.b' }]);
      service.unlink('req.a', { type: 'related_to', to: 'req.b' });
      expect(service.get('req.a')?.edges).toEqual([]);
      service.note('req.a', { by: 'dev', note: 'seen', action: 'note' });
      // link/unlink/note all leave audit trails in the node's review log.
      const review = service.get('req.a')?.review ?? [];
      expect(review.some((e) => e.note === 'seen' && e.action === 'note')).toBe(true);
    });
  });

  it('bulkUpsert reports created vs total', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      service.upsert(spec('req.a'));
      expect(service.bulkUpsert([spec('req.a'), spec('req.b'), spec('req.c')])).toEqual({
        created: 2,
        total: 3,
      });
    });
  });

  it('opens lazily from root + sourceRoot override, and close() lets the next access re-open', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const storeDir = join(dir, 'store');
      mkdirSync(join(storeDir, '.superwagui', 'specs'), { recursive: true });
      const service = new SpecService({ root: storeDir, sourceRoot: codeRoot });
      expect(service.sourceRoot).toBe(codeRoot);
      service.close();
      expect(service.sourceRoot).toBe(codeRoot); // re-opens lazily
    });
  });

  it('throws when neither a store nor a root is provided', () => {
    const service = new SpecService();
    expect(() => service.store).toThrow(/needs a store/);
  });
});

describe('SpecService — W-9 facts resolution', () => {
  it('prefers an explicit facts path; defaults under the source root', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const service = new SpecService();
      expect(service.resolveFactsPath(codeRoot, '/tmp/x/facts.json')).toBe('/tmp/x/facts.json');
      expect(service.resolveFactsPath(codeRoot)).toBe(defaultFactsPath(codeRoot));
      expect(defaultFactsPath(codeRoot)).toBe(join(codeRoot, '.superwagui', 'facts.json'));
    });
  });

  it('scan writes facts to the resolved default path', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const service = new SpecService();
      const result = service.scan({ sourceRoot: codeRoot });
      expect(result.outPath).toBe(defaultFactsPath(codeRoot));
      expect(existsSync(result.outPath)).toBe(true);
      expect(result.factCount).toBeGreaterThan(0);
    });
  });

  it('resolveFacts auto-rescans when facts are stale (B-3)', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const service = new SpecService();
      service.scan({ sourceRoot: codeRoot });
      sleepMs(20);
      writeFileSync(
        join(codeRoot, 'beta.ts'),
        'export function beta(): string {\n  return "b";\n}\n',
        'utf8',
      );
      const resolution = service.resolveFacts({ sourceRoot: codeRoot });
      expect(resolution.rescanned).toBe(true);
      expect(resolution.facts?.some((f) => f.file.endsWith('beta.ts'))).toBe(true);
    });
  });

  it('resolveFacts skips the auto-scan when the source root is not a code repo', () => {
    withTempDir((dir) => {
      const emptyRoot = join(dir, 'empty');
      mkdirSync(emptyRoot, { recursive: true });
      const service = new SpecService();
      const resolution = service.resolveFacts({ sourceRoot: emptyRoot });
      expect(resolution.facts).toBeNull();
      expect(resolution.rescanned).toBe(false);
      expect(resolution.skippedNotCodeRoot).toBe(true);
      expect(existsSync(defaultFactsPath(emptyRoot))).toBe(false);
    });
  });

  it('surfaces the WS0 migration hint for a legacy facts file only', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const legacyDir = join(codeRoot, 'facts');
      mkdirSync(legacyDir, { recursive: true });
      writeFileSync(
        join(legacyDir, 'facts.json'),
        '{"generatedAt":"2026-01-01T00:00:00.000Z","fileCount":0,"facts":[]}',
        'utf8',
      );
      const service = new SpecService();
      const hint = service.migrationHint(codeRoot);
      expect(hint).not.toBeNull();
      expect(hint).toContain('legacy');
      expect(hint).toContain('swg_scan');
      expect(service.migrationHint(codeRoot, 'CUSTOM_SCAN')).toContain('CUSTOM_SCAN');
      // explicit path wins: no hint, and the legacy file is never read or moved.
      const resolution = service.resolveFacts({
        sourceRoot: codeRoot,
        factsPath: defaultFactsPath(codeRoot),
      });
      expect(resolution.migrationHint).toBeNull();
      // default facts missing + code root → auto-scan, no crash.
      expect(resolution.rescanned).toBe(true);
      expect(resolution.facts).not.toBeNull();
      expect(existsSync(join(legacyDir, 'facts.json'))).toBe(true);
    });
  });
});

describe('SpecService — verify gates', () => {
  it('testsGate reports success and failure with exact details', () => {
    withTempDir((dir) => {
      const service = new SpecService();
      expect(service.testsGate('true', dir)).toEqual({
        passed: true,
        detail: `test command succeeded: true (cwd ${dir})`,
      });
      const bad = service.testsGate('false', dir);
      expect(bad.passed).toBe(false);
      expect(bad.detail).toBe('test command failed (exit 1): false');
    });
  });

  it('citationsGate: empty store fails with the no-specs detail; verified sources pass', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      const empty = service.citationsGate();
      expect(empty.passed).toBe(false);
      expect(empty.detail).toBe('citations verified 0/0 (store has no specs)');
      service.upsert(spec('req.a', { status: 'under_review', sources: verifiedSource(codeRoot) }));
      const ok = service.citationsGate();
      expect(ok.passed).toBe(true);
      expect(ok.detail).toBe('citations verified 1/1');
      expect(ok.failingIds).toEqual([]);
    });
  });

  it('citationsGate lists failing spec ids for a bad digest', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      service.upsert(
        spec('req.a', {
          status: 'under_review',
          sources: [{ path: 'alpha.ts', startLine: 1, endLine: 2, digest: 'deadbeef', certainty: 'static' as const }],
        }),
      );
      const res = service.citationsGate();
      expect(res.passed).toBe(false);
      expect(res.failingIds).toEqual(['req.a']);
    });
  });

  it('driftGate reports clean drift on fresh facts', () => {
    withTempDir((dir) => {
      const codeRoot = makeCodeRoot(dir);
      const store = makeStore(dir, codeRoot);
      const service = new SpecService({ store });
      service.scan({ sourceRoot: codeRoot });
      service.upsert(spec('req.a', { status: 'under_review', sources: verifiedSource(codeRoot) }));
      const { report, resolution } = service.driftGate();
      expect(resolution.rescanned).toBe(false);
      expect(report).not.toBeNull();
      expect(report?.drift).toEqual([]);
      expect(report?.clean).toBe(1);
    });
  });

  it('driftGate returns a null report when the source root is not a code repo', () => {
    withTempDir((dir) => {
      const storeDir = join(dir, 'store');
      mkdirSync(join(storeDir, '.superwagui', 'specs'), { recursive: true });
      const emptyRoot = join(dir, 'empty');
      mkdirSync(emptyRoot, { recursive: true });
      const store = SpecStore.open(storeDir, { sourceRoot: emptyRoot });
      const service = new SpecService({ store });
      const { report, resolution } = service.driftGate();
      expect(report).toBeNull();
      expect(resolution.skippedNotCodeRoot).toBe(true);
    });
  });
});