// Phase 1 status CLI. Usage: npx tsx packages/orchestration/src/cli.ts status
// Loads .superwagui/session.json from the current working directory; with no
// session file, reports a fresh IDLE pipeline.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Pipeline } from './pipeline.js';

const SESSION_RELATIVE = join('.superwagui', 'session.json');

function main(argv: string[]): void {
  const subcommand = argv[0];
  if (subcommand !== 'status') {
    process.stderr.write(`unknown subcommand: ${subcommand ?? '(none)'} — expected "status"\n`);
    process.exit(2);
  }
  const sessionPath = join(process.cwd(), SESSION_RELATIVE);
  const pipeline = existsSync(sessionPath)
    ? Pipeline.load(sessionPath)
    : new Pipeline();
  process.stdout.write(JSON.stringify(pipeline.status(), null, 2) + '\n');
}

main(process.argv.slice(2));