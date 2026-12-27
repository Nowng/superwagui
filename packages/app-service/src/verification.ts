// Phase 3: real verification backend for the DONE-path gates.
//
// `runVerification` is a pure aggregation over three injectable checks
// (tests, citations, drift). The CLI wires real backends into it; unit
// tests inject fakes. Every failing check must carry actionable
// suggestions — "what to fix, with which tool" — never just "failed".
import type { GateId, OverrideRecord } from '@superwagui/core';

export type CheckId = 'tests' | 'citations' | 'drift';

export interface CheckOutcome {
  id: CheckId;
  passed: boolean;
  detail?: string;
  suggestions: string[];
  /** v1.2 WS4 OBS-A: attribution of a valid session override on this FAILed
   *  gate — `(override active: by=<who> reason=<reason>)`. Set only on failing
   *  checks that have a matching override; verify never consumes overrides. */
  annotation?: string;
}

export interface VerificationReport {
  ok: boolean;
  checks: CheckOutcome[];
  /** v1.2 WS4 OBS-A: `N override(s) active` — present only when at least one
   *  valid override matches a failing gate (N counts matching records). */
  overrideSummary?: string;
}

/** Injectable backends. Each returns a raw result; suggestions are added here. */
export interface VerificationDeps {
  runTests: () => { passed: boolean; detail?: string };
  verifyCitations: () => { passed: boolean; detail?: string; failingIds?: string[] };
  checkDrift: () => { passed: boolean; detail?: string; driftKinds?: string[] };
}

/** Which gate each check feeds — used to generate override suggestions. */
const CHECK_GATE: Record<CheckId, GateId> = {
  tests: 'tests_pass',
  citations: 'citations_ok',
  drift: 'no_blocking_drift',
};

export function runVerification(
  deps: VerificationDeps,
  /** v1.2 WS4 OBS-A: the session's overrides. Read-only input for
   *  annotations — verify never consumes, clears, or mutates them
   *  (consumption stays at `advance`). */
  activeOverrides: OverrideRecord[] = [],
): VerificationReport {
  const checks: CheckOutcome[] = [];

  const tests = deps.runTests();
  checks.push({
    id: 'tests',
    passed: tests.passed,
    detail: tests.detail,
    suggestions: tests.passed
      ? []
      : [
          'Fix the failing tests, then re-run `pnpm test` (or the configured test command).',
          `The ${CHECK_GATE.tests} gate is not overridable by design (only citations_ok and no_blocking_drift accept human overrides) — fix the failing tests before advancing.`,
        ],
  });

  const citations = deps.verifyCitations();
  checks.push({
    id: 'citations',
    passed: citations.passed,
    detail: citations.detail,
    suggestions: citations.passed
      ? []
      : [
          'Identify failing specs: call the `swg_verify_citations` MCP tool (or `swg_verify_citations` with `ids`) against the store root.',
          'For each failing spec: repair its sources (file exists, line range correct, digest matches) via `swg_spec_upsert`, then re-run verification.',
          'To send a failing spec back for repair: `spwg review rework <id>` — or, when the spec no longer applies, supersede it: `spwg review supersede <id> --from <new-spec.md>`.',
          citations.failingIds?.length
            ? `Failing spec ids: ${citations.failingIds.join(', ')}.`
            : undefined,
          `If citations cannot be fixed now, a human must record an override: spwg override ${CHECK_GATE.citations} --by <who> --reason "<why>".`,
        ].filter((s): s is string => s !== undefined),
  });

  const drift = deps.checkDrift();
  checks.push({
    id: 'drift',
    passed: drift.passed,
    detail: drift.detail,
    suggestions: drift.passed
      ? []
      : [
          'Inspect drift: call the `swg_check_drift` MCP tool (or re-run the drift backend) against the store root.',
          'For each drifted spec: update its source citations to the current code (path/lines/digest) via `swg_spec_upsert`, or supersede the spec if it no longer applies.',
          'For drifted specs that cannot be re-cited right now: `spwg review rework <id>` to send one back for repair, or `spwg review supersede <id> --from <new-spec.md>` if the spec no longer applies.',
          drift.driftKinds?.length
            ? `Drift kinds seen: ${drift.driftKinds.join(', ')} (changed = code edited under the citation, moved = citation shifted, missing = cited file gone).`
            : undefined,
          `If drift is accepted risk, a human must record an override: spwg override ${CHECK_GATE.drift} --by <who> --reason "<why>".`,
        ].filter((s): s is string => s !== undefined),
  });

  // v1.2 WS4 OBS-A: annotate FAILed checks whose gate has a valid override.
  // Validity mirrors gates.ts `hasValidOverride` (a complete, attributable
  // record). The latest matching record wins the annotation text; the
  // summary counts every matching record.
  let activeCount = 0;
  for (const check of checks) {
    if (check.passed) continue;
    const gate = CHECK_GATE[check.id];
    const matching = activeOverrides.filter(
      (o) =>
        o.gate === gate &&
        o.by.trim().length > 0 &&
        o.reason.trim().length > 0 &&
        o.at.trim().length > 0,
    );
    if (matching.length === 0) continue;
    const latest = matching[matching.length - 1];
    check.annotation = `(override active: by=${latest.by} reason=${latest.reason})`;
    activeCount += matching.length;
  }

  const report: VerificationReport = { ok: checks.every((c) => c.passed), checks };
  if (activeCount > 0) report.overrideSummary = `${activeCount} override(s) active`;
  return report;
}

/** Maps a verification report onto the pipeline context flags. */
export function applyVerification(
  report: VerificationReport,
): { testsPassed?: boolean; citationsPassed?: boolean; driftPassed?: boolean } {
  const byId = new Map(report.checks.map((c) => [c.id, c]));
  return {
    testsPassed: byId.get('tests')?.passed,
    citationsPassed: byId.get('citations')?.passed,
    driftPassed: byId.get('drift')?.passed,
  };
}