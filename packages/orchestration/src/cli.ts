// Phase 1 status CLI + Phase 2 validation subcommands.
// Usage: npx tsx packages/orchestration/src/cli.ts status
//        npx tsx packages/orchestration/src/cli.ts validate-specs <drafts.json>
//        npx tsx packages/orchestration/src/cli.ts validate-plan <plan.json>
// Loads .superwagui/session.json from the current working directory; with no
// session file, reports a fresh IDLE pipeline.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pipeline } from './pipeline.js';
import { validatePlanBinding, validateSpecDrafts } from './spec-binding.js';

const SESSION_RELATIVE = join('.superwagui', 'session.json');

function readJsonFile(file: string): { ok: true; value: unknown } | { ok: false } {
  if (!existsSync(file)) {
    process.stdout.write(`file not found: ${file}\n`);
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch {
    process.stdout.write(`invalid JSON: ${file}\n`);
    return { ok: false };
  }
}

function main(argv: string[]): void {
  const subcommand = argv[0];
  if (subcommand === 'status') {
    const sessionPath = join(process.cwd(), SESSION_RELATIVE);
    const pipeline = existsSync(sessionPath)
      ? Pipeline.load(sessionPath)
      : new Pipeline();
    process.stdout.write(JSON.stringify(pipeline.status(), null, 2) + '\n');
    return;
  }
  if (subcommand === 'validate-specs' || subcommand === 'validate-plan') {
    const file = argv[1];
    if (!file) {
      process.stderr.write(`missing <file.json> argument for ${subcommand}\n`);
      process.exit(2);
    }
    const parsed = readJsonFile(file);
    if (!parsed.ok) process.exit(2);
    if (subcommand === 'validate-plan' && !Array.isArray(parsed.value)) {
      process.stdout.write(`plan file must contain a JSON array of tasks: ${file}\n`);
      process.exit(2);
    }
    const result =
      subcommand === 'validate-specs'
        ? validateSpecDrafts(parsed.value)
        : validatePlanBinding(parsed.value as never[]);
    if (result.ok) {
      process.stdout.write('validation passed\n');
      return;
    }
    for (const error of result.errors) {
      process.stdout.write(`${error}\n`);
    }
    process.exit(1);
  }
  process.stderr.write(
    `unknown subcommand: ${subcommand ?? '(none)'} — expected "status", "validate-specs", or "validate-plan"\n`,
  );
  process.exit(2);
}

main(process.argv.slice(2));