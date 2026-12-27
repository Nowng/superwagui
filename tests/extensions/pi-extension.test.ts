import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import superwaguiPiExtension, {
  BOOTSTRAP_MARKER,
  DEFAULT_CLI_PATH,
  DEFAULT_SKILL_PATH,
  firstNonCompactionSummaryIndex,
  getBootstrapContent,
  getBootstrapSnapshot,
  messageContainsBootstrap,
  resetBootstrapCache,
  stripFrontmatter,
  type ContextEvent,
  type ContextMessage,
  type PiExtensionAPI,
} from '@superwagui/pi-extension';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../..');

interface FakePi extends PiExtensionAPI {
  handlers: Map<string, (event?: unknown) => unknown>;
  emit(event: string, payload?: unknown): unknown;
}

function makeFakePi(): FakePi {
  const handlers = new Map<string, (event?: unknown) => unknown>();
  const pi: FakePi = {
    handlers,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    on(event: string, handler: any): void {
      handlers.set(event, handler as (event?: unknown) => unknown);
    },
    emit(event: string, payload?: unknown): unknown {
      const handler = handlers.get(event);
      if (!handler) throw new Error(`no handler registered for ${event}`);
      return handler(payload);
    },
  };
  return pi;
}

beforeEach(() => {
  resetBootstrapCache();
});

describe('spwg-using-superwagui bootstrap skill', () => {
  it('exists at the documented path', () => {
    expect(existsSync(DEFAULT_SKILL_PATH)).toBe(true);
    expect(DEFAULT_SKILL_PATH).toBe(
      resolve(repoRoot, 'packages/skills/spwg-using-superwagui/SKILL.md'),
    );
    // The committed bundle must ship with the package (pi install = bare clone).
    expect(existsSync(DEFAULT_CLI_PATH)).toBe(true);
    expect(DEFAULT_CLI_PATH).toBe(resolve(repoRoot, 'bin/spwg.mjs'));
  });

  it('declares the forced pipeline flow and override policy', () => {
    const content = readFileSync(DEFAULT_SKILL_PATH, 'utf8');
    // Forced process declaration: a new development request starts at CLARIFYING.
    expect(content).toMatch(/CLARIFYING/);
    expect(content).toMatch(/brainstorming/i);
    // Human-override policy: the only escape is a recorded override.
    expect(content).toMatch(/override/i);
    expect(content).toMatch(/--by/);
    expect(content).toMatch(/--reason/);
    // Points at pipeline semantics and the gates document.
    expect(content).toMatch(/03-CORE-WORKFLOW/);
    expect(content).toMatch(/06-AUTOMATION-AND-HOOKS/);
  });
});

describe('getBootstrapContent', () => {
  it('wraps the skill body in the extremely-important marker', () => {
    const bootstrap = getBootstrapContent();
    expect(bootstrap).not.toBeNull();
    expect(bootstrap).toContain('<EXTREMELY_IMPORTANT>');
    expect(bootstrap).toContain('</EXTREMELY_IMPORTANT>');
    expect(bootstrap).toContain(BOOTSTRAP_MARKER);
  });

  it('strips YAML frontmatter from the skill body', () => {
    const skill = readFileSync(DEFAULT_SKILL_PATH, 'utf8');
    expect(skill).toMatch(/^---\n/); // skill file has frontmatter
    const bootstrap = getBootstrapContent() as string;
    // frontmatter keys must not leak into the injected bootstrap
    expect(bootstrap).not.toMatch(/^name:/m);
    // but the body content must be present
    const bodyStart = stripFrontmatter(skill).slice(0, 40);
    expect(bootstrap).toContain(bodyStart);
  });

  it('includes CLI usage for status/advance/verify/override', () => {
    const bootstrap = getBootstrapContent() as string;
    expect(bootstrap).toContain(`node ${DEFAULT_CLI_PATH} status`);
    expect(bootstrap).toContain(`node ${DEFAULT_CLI_PATH} advance`);
    expect(bootstrap).toContain(`node ${DEFAULT_CLI_PATH} verify`);
    expect(bootstrap).toContain(`node ${DEFAULT_CLI_PATH} override`);
  });

  it('caches and resets', () => {
    const first = getBootstrapContent();
    const second = getBootstrapContent();
    expect(second).toBe(first);
    resetBootstrapCache();
    // after reset, content is rebuilt (equal, cache cleared)
    expect(getBootstrapContent()).toBe(first);
  });
});

describe('getBootstrapSnapshot (WS6 bootstrap state snapshot)', () => {
  let ws: string;
  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), 'spwg-ws6-'));
  });
  afterEach(() => {
    rmSync(ws, { recursive: true, force: true });
  });

  const writeSession = (state: string): void => {
    mkdirSync(join(ws, '.superwagui'), { recursive: true });
    writeFileSync(join(ws, '.superwagui', 'session.json'), JSON.stringify({ state, ctx: {} }));
  };
  const storeDir = (): string => join(ws, '.superwagui', 'specs');

  it('builds the single-line pointer from session.json + store dir', () => {
    writeSession('IMPLEMENTING');
    mkdirSync(join(storeDir(), 'requirements'), { recursive: true });
    writeFileSync(join(storeDir(), 'requirements', 'a.md'), 'x');
    writeFileSync(join(storeDir(), 'requirements', 'b.md'), 'y');
    const line = getBootstrapSnapshot(ws);
    expect(line).toBe(`superwagui: pipeline IMPLEMENTING, store: ${storeDir()} (2 specs)`);
  });

  it('pluralizes a single spec correctly', () => {
    writeSession('CLARIFYING');
    mkdirSync(storeDir(), { recursive: true });
    writeFileSync(join(storeDir(), 'only.md'), 'x');
    expect(getBootstrapSnapshot(ws)).toBe(`superwagui: pipeline CLARIFYING, store: ${storeDir()} (1 spec)`);
  });

  it('pointer carries no legalNext information', () => {
    writeSession('DONE');
    const line = getBootstrapSnapshot(ws) as string;
    expect(line).not.toMatch(/legal/i);
  });

  it('counts 0 specs when the store dir is missing', () => {
    writeSession('CLARIFYING');
    expect(getBootstrapSnapshot(ws)).toBe(`superwagui: pipeline CLARIFYING, store: ${storeDir()} (0 specs)`);
  });

  it('returns null when there is no session.json (zero extra output elsewhere)', () => {
    expect(getBootstrapSnapshot(ws)).toBeNull();
  });

  it('returns null on malformed session.json without throwing', () => {
    mkdirSync(join(ws, '.superwagui'), { recursive: true });
    writeFileSync(join(ws, '.superwagui', 'session.json'), '{not json');
    expect(getBootstrapSnapshot(ws)).toBeNull();
  });

  it('appends the pointer line to the injected bootstrap in a superwagui workspace', () => {
    writeSession('VERIFYING');
    const prev = process.cwd();
    process.chdir(ws);
    try {
      const pi = makeFakePi();
      superwaguiPiExtension(pi);
      const event: ContextEvent = {
        messages: [{ role: 'user', content: 'go' }] as ContextMessage[],
      };
      const result = pi.emit('context', event) as { messages: ContextMessage[] };
      const text = (result.messages[0].content as Array<{ type: string; text: string }>)[0].text;
      expect(text).toContain('superwagui: pipeline VERIFYING, store:');
      // bootstrap content is still intact
      expect(text).toContain(BOOTSTRAP_MARKER);
    } finally {
      process.chdir(prev);
    }
  });

  it('injects the bootstrap unchanged outside a superwagui workspace', () => {
    const prev = process.cwd();
    process.chdir(ws); // no .superwagui here
    try {
      const pi = makeFakePi();
      superwaguiPiExtension(pi);
      const event: ContextEvent = {
        messages: [{ role: 'user', content: 'go' }] as ContextMessage[],
      };
      const result = pi.emit('context', event) as { messages: ContextMessage[] };
      const text = (result.messages[0].content as Array<{ type: string; text: string }>)[0].text;
      expect(text).not.toContain('superwagui: pipeline');
    } finally {
      process.chdir(prev);
    }
  });
});

describe('stripFrontmatter', () => {
  it('removes a leading --- block', () => {
    expect(stripFrontmatter('---\nname: x\n---\nbody here')).toBe('body here');
  });

  it('passes through content without frontmatter', () => {
    expect(stripFrontmatter('just body')).toBe('just body');
  });
});

describe('messageContainsBootstrap', () => {
  it('detects the marker in string content', () => {
    expect(messageContainsBootstrap({ role: 'user', content: `x ${BOOTSTRAP_MARKER} y` })).toBe(
      true,
    );
  });

  it('detects the marker in block-array content', () => {
    expect(
      messageContainsBootstrap({
        role: 'user',
        content: [{ type: 'text', text: BOOTSTRAP_MARKER }],
      }),
    ).toBe(true);
  });

  it('ignores unrelated messages', () => {
    expect(messageContainsBootstrap({ role: 'user', content: 'hello' })).toBe(false);
    expect(messageContainsBootstrap({ role: 'user', content: [{ type: 'text', text: 'hi' }] })).toBe(
      false,
    );
    expect(messageContainsBootstrap({ role: 'user', content: 42 })).toBe(false);
  });
});

describe('firstNonCompactionSummaryIndex', () => {
  it('returns 0 when no compaction summaries lead', () => {
    expect(firstNonCompactionSummaryIndex([{ role: 'user' }, { role: 'assistant' }])).toBe(0);
  });

  it('skips leading compactionSummary messages', () => {
    const messages = [
      { role: 'compactionSummary' },
      { role: 'compactionSummary' },
      { role: 'user' },
    ];
    expect(firstNonCompactionSummaryIndex(messages)).toBe(2);
  });
});

describe('superwaguiPiExtension', () => {
  it('registers session_start, session_compact, and context handlers', () => {
    const pi = makeFakePi();
    superwaguiPiExtension(pi);
    expect(pi.handlers.has('session_start')).toBe(true);
    expect(pi.handlers.has('session_compact')).toBe(true);
    expect(pi.handlers.has('context')).toBe(true);
  });

  it('injects the bootstrap after leading compaction summaries on context', () => {
    const pi = makeFakePi();
    superwaguiPiExtension(pi);
    const event: ContextEvent = {
      messages: [
        { role: 'compactionSummary', content: 'earlier work' },
        { role: 'user', content: 'do the thing' },
      ] as ContextMessage[],
    };
    const result = pi.emit('context', event) as { messages: ContextMessage[] };
    expect(result.messages.length).toBe(3);
    expect(result.messages[0].role).toBe('compactionSummary');
    expect(result.messages[1].role).toBe('user');
    expect(messageContainsBootstrap(result.messages[1])).toBe(true);
    expect(result.messages[2].content).toBe('do the thing');
  });

  it('does not double-inject when the bootstrap is already present', () => {
    const pi = makeFakePi();
    superwaguiPiExtension(pi);
    const bootstrap = getBootstrapContent() as string;
    const event: ContextEvent = {
      messages: [{ role: 'user', content: [{ type: 'text', text: bootstrap }] }] as ContextMessage[],
    };
    const result = pi.emit('context', event) as { messages: ContextMessage[] } | void;
    expect(result).toBeUndefined();
  });

  it('re-arms injection after session_start and session_compact', () => {
    const pi = makeFakePi();
    superwaguiPiExtension(pi);
    const bootstrap = getBootstrapContent() as string;
    const withBootstrap: ContextEvent = {
      messages: [{ role: 'user', content: [{ type: 'text', text: bootstrap }] }] as ContextMessage[],
    };
    // already present → no injection
    expect(pi.emit('context', withBootstrap)).toBeUndefined();
    // session_start re-arms; a fresh message list gets the bootstrap again
    pi.emit('session_start');
    const fresh: ContextEvent = { messages: [{ role: 'user', content: 'new turn' }] as ContextMessage[] };
    const result = pi.emit('context', fresh) as { messages: ContextMessage[] };
    expect(result.messages.length).toBe(2);
    expect(messageContainsBootstrap(result.messages[0])).toBe(true);
  });
});