// superwagui pi extension — SessionStart/context bootstrap injection.
//
// Mirrors the superpowers pattern (repo/superpowers/.pi/extensions/superpowers.ts):
// the bootstrap is returned from the `context` handler so it reaches the
// provider on every request without being written to session history, and is
// re-armed on session_start / session_compact.
//
// The ExtensionAPI shape is declared structurally here (no dependency on
// @earendil-works/pi-coding-agent) so the extension stays testable with a
// fake pi object.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BOOTSTRAP_MARKER = 'superwagui:using-superwagui bootstrap';
const EXTREMELY_IMPORTANT_MARKER = '<EXTREMELY_IMPORTANT>';

const extensionDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(extensionDir, '../..');
export const DEFAULT_SKILL_PATH = resolve(
  packageRoot,
  'packages/skills/sw-using-superwagui/SKILL.md',
);
// The bundled CLI (bin/sw.mjs, committed) runs with zero npm dependencies,
// so it works in a bare `pi install` clone where node_modules does not exist.
export const DEFAULT_CLI_PATH = resolve(packageRoot, 'bin/sw.mjs');

export interface ContextMessage {
  role?: string;
  content?: unknown;
  timestamp?: number;
}

export interface ContextEvent {
  messages: ContextMessage[];
}

export interface ContextResult {
  messages: ContextMessage[];
}

// Structural subset of pi's ExtensionAPI (the events this extension uses).
export interface PiExtensionAPI {
  on(event: 'session_start', handler: () => void | Promise<void>): void;
  on(event: 'session_compact', handler: () => void | Promise<void>): void;
  on(
    event: 'context',
    handler: (event: ContextEvent) => ContextResult | void | Promise<ContextResult | void>,
  ): void;
}

let cachedBootstrap: string | null | undefined;

export default function superwaguiPiExtension(pi: PiExtensionAPI): void {
  let injectBootstrap = true;
  let bootstrapTimestamp = Date.now();

  pi.on('session_start', () => {
    injectBootstrap = true;
    bootstrapTimestamp = Date.now();
  });

  pi.on('session_compact', () => {
    injectBootstrap = true;
    bootstrapTimestamp = Date.now();
  });

  // Context-handler messages go to the provider but are never written to
  // session history, so the bootstrap must be injected into every provider
  // request for the whole session.
  pi.on('context', (event) => {
    if (!injectBootstrap) return;
    if (event.messages.some(messageContainsBootstrap)) return;

    const bootstrap = getBootstrapContent();
    if (!bootstrap) return;

    const bootstrapMessage: ContextMessage = {
      role: 'user',
      content: [{ type: 'text', text: bootstrap }],
      timestamp: bootstrapTimestamp,
    };

    const insertAt = firstNonCompactionSummaryIndex(event.messages);
    return {
      messages: [
        ...event.messages.slice(0, insertAt),
        bootstrapMessage,
        ...event.messages.slice(insertAt),
      ],
    };
  });
}

export function getBootstrapContent(
  skillPath: string = DEFAULT_SKILL_PATH,
  cliPath: string = DEFAULT_CLI_PATH,
): string | null {
  if (cachedBootstrap !== undefined) return cachedBootstrap;

  try {
    const skillContent = readFileSync(skillPath, 'utf8');
    const body = stripFrontmatter(skillContent);
    cachedBootstrap = `${EXTREMELY_IMPORTANT_MARKER}
${BOOTSTRAP_MARKER}

You have superwagui. The pipeline is mandatory: new development requests
enter CLARIFYING (brainstorming) first; gates block transitions until their
checks pass. Only the evidence gates (citations_ok, no_blocking_drift)
accept a recorded human override (audit-logged); every other blocked gate
must be fixed.

The sw-using-superwagui skill content is included below and is already
loaded for this session. Follow it now. Do not try to load
sw-using-superwagui again.

${body}

## superwagui CLI

Run the bundled pipeline CLI (zero npm dependencies) from the project root
that owns the pipeline session:

\`\`\`bash
node ${cliPath} status            # state + blockers
node ${cliPath} advance <STATE>   # gated transition
node ${cliPath} verify            # tests + citations + drift
node ${cliPath} override <gate> --by <who> --reason <text>
\`\`\`

If that path does not exist (source checkout), run the same subcommands via
\`npx tsx packages/orchestration/src/cli.ts\` from the superwagui repo root.

Skills live in \`packages/skills/\`; read the relevant SKILL.md with your
read tool when a stage applies. Pipeline semantics: \`docs/specs/03-CORE-WORKFLOW.md\`;
gates: \`docs/specs/06-AUTOMATION-AND-HOOKS.md\`.
</EXTREMELY_IMPORTANT>`;
    return cachedBootstrap;
  } catch {
    cachedBootstrap = null;
    return null;
  }
}

export function stripFrontmatter(content: string): string {
  const match = content.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/);
  return (match ? match[1] : content).trim();
}

export function messageContainsBootstrap(message: unknown): boolean {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content.includes(BOOTSTRAP_MARKER);
  if (!Array.isArray(content)) return false;
  return content.some((part) => {
    return (
      part &&
      typeof part === 'object' &&
      (part as { type?: unknown }).type === 'text' &&
      typeof (part as { text?: string }).text === 'string' &&
      (part as { text: string }).text.includes(BOOTSTRAP_MARKER)
    );
  });
}

export function firstNonCompactionSummaryIndex(messages: unknown[]): number {
  let index = 0;
  while ((messages[index] as { role?: unknown } | undefined)?.role === 'compactionSummary') {
    index += 1;
  }
  return index;
}

// Test helper: reset the module-level cache between cases.
export function resetBootstrapCache(): void {
  cachedBootstrap = undefined;
}