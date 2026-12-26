// Phase 3: real verification backend for the DONE-path gates.
//
// `runVerification` is a pure aggregation over three injectable checks
// (tests, citations, drift). The CLI wires real backends into it; unit
// tests inject fakes. Every failing check must carry actionable
// suggestions — "what to fix, with which tool" — never just "failed".
import type { GateId } from '@superwagui/core';

export type CheckId = 'tests' | 'citations' | 'drift';

export interface CheckOutcome {
  id: CheckId;
  passed: boolean;
  detail?: string;
  suggestions: string[];
}

export interface VerificationReport {
  ok: boolean;
  checks: CheckOutcome[];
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

export function runVerification(deps: VerificationDeps): VerificationReport {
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
          `If the failure is a known-accepted risk, a human must record an override: sw override ${CHECK_GATE.tests} --by <who> --reason "<why>" — the reason is mandatory and lands in the audit log.`,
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
          citations.failingIds?.length
            ? `Failing spec ids: ${citations.failingIds.join(', ')}.`
            : undefined,
          `If citations cannot be fixed now, a human must record an override: sw override ${CHECK_GATE.citations} --by <who> --reason "<why>".`,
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
          drift.driftKinds?.length
            ? `Drift kinds seen: ${drift.driftKinds.join(', ')} (changed = code edited under the citation, moved = citation shifted, missing = cited file gone).`
            : undefined,
          `If drift is accepted risk, a human must record an override: sw override ${CHECK_GATE.drift} --by <who> --reason "<why>".`,
        ].filter((s): s is string => s !== undefined),
  });

  return { ok: checks.every((c) => c.passed), checks };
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