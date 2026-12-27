// Pure validation layer for the SPEC_BINDING / PLANNING phases (approach C).
// superwagui never imports wagui; spec-node shapes mirror wagui's core models
// (repo/wagui/packages/core/src/models/spec.ts) so the payloads produced here
// can be handed to the `wg_spec_upsert` MCP tool by the bind skill.
import type { TaskBinding } from '@superwagui/core';

/** wagui spec id format (see repo/wagui/packages/core/src/models/spec.ts). */
export const SPEC_ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/;

/** Forward-path statuses allowed at bind time (docs/specs/05 §5.8.0.3):
 *  `confirmed` requires citation verification and is only reached after
 *  implementation adds real code citations. */
export const BIND_STATUSES = ['generated', 'under_review'] as const;
export type BindStatus = (typeof BIND_STATUSES)[number];

const SPEC_TYPES = ['requirement', 'design-decision', 'impl-note', 'test-case', 'constraint'] as const;
const SPEC_NATURES = ['business', 'presentation', 'technical'] as const;
const SPEC_ORIGINS = ['explicit', 'inferred'] as const;

export interface SpecDraft {
  id: string;
  title: string;
  type?: string;
  nature?: string;
  origin?: string;
  confidence?: number;
  status?: BindStatus;
  ears?: string | null;
  body?: string;
}

export interface NormalizedSpec {
  /** Ready to pass as the `node` argument of `wg_spec_upsert`. */
  node: Record<string, unknown>;
  body?: string;
  note: string;
}

type DraftResult = { ok: true; value: NormalizedSpec } | { ok: false; errors: string[] };

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/** Validate one draft and fill wagui node defaults. */
export function normalizeSpecDraft(draft: unknown): DraftResult {
  const errors: string[] = [];
  if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) {
    return { ok: false, errors: ['spec draft <unknown>: not an object'] };
  }
  const d = draft as Record<string, unknown>;
  const label = isNonEmptyString(d.id) ? d.id : '<unknown>';

  if (!isNonEmptyString(d.id) || !SPEC_ID_PATTERN.test(d.id)) {
    errors.push(`spec draft ${label}: invalid spec id ${JSON.stringify(d.id)}`);
  }
  if (!isNonEmptyString(d.title)) {
    errors.push(`spec draft ${label}: title must be a non-empty string`);
  }
  if (d.type !== undefined && !SPEC_TYPES.includes(d.type as (typeof SPEC_TYPES)[number])) {
    errors.push(`spec draft ${label}: invalid type ${JSON.stringify(d.type)}`);
  }
  if (d.nature !== undefined && !SPEC_NATURES.includes(d.nature as (typeof SPEC_NATURES)[number])) {
    errors.push(`spec draft ${label}: invalid nature ${JSON.stringify(d.nature)}`);
  }
  if (d.origin !== undefined && !SPEC_ORIGINS.includes(d.origin as (typeof SPEC_ORIGINS)[number])) {
    errors.push(`spec draft ${label}: invalid origin ${JSON.stringify(d.origin)}`);
  }
  if (d.confidence !== undefined) {
    if (typeof d.confidence !== 'number' || Number.isNaN(d.confidence) || d.confidence < 0 || d.confidence > 1) {
      errors.push(`spec draft ${label}: confidence must be a number in 0..1`);
    }
  }
  if (d.status !== undefined && !BIND_STATUSES.includes(d.status as BindStatus)) {
    errors.push(
      `spec draft ${label}: status ${JSON.stringify(d.status)} is not allowed at bind time ` +
        `(only generated/under_review; confirmed requires verified citations)`,
    );
  }
  if (errors.length > 0) return { ok: false, errors };

  const node: Record<string, unknown> = {
    id: d.id,
    title: d.title,
    type: d.type ?? 'requirement',
    nature: d.nature ?? 'technical',
    origin: d.origin ?? 'explicit',
    confidence: d.confidence ?? 0.5,
    status: d.status ?? 'generated',
    sources: [],
    edges: [],
    review: [],
  };
  const value: NormalizedSpec = { node, note: 'bound from design (phase 2)' };
  if (typeof d.body === 'string' && d.body.trim().length > 0) {
    value.body = d.body;
  }
  if (typeof d.ears === 'string' && d.ears.trim().length > 0) {
    node.ears = d.ears;
  }
  return { ok: true, value };
}

/** Validate a batch of drafts; also rejects duplicate ids. */
export function validateSpecDrafts(
  drafts: unknown,
): { ok: true; specs: NormalizedSpec[] } | { ok: false; errors: string[] } {
  if (!Array.isArray(drafts)) {
    return { ok: false, errors: ['spec drafts must be a JSON array'] };
  }
  const errors: string[] = [];
  const specs: NormalizedSpec[] = [];
  for (const draft of drafts) {
    const r = normalizeSpecDraft(draft);
    if (r.ok) specs.push(r.value);
    else errors.push(...r.errors);
  }
  const seen = new Set<string>();
  for (const spec of specs) {
    const id = spec.node.id as string;
    if (seen.has(id)) errors.push(`duplicate spec id: ${id}`);
    seen.add(id);
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, specs };
}

/** Validate that every task binds at least one spec, optionally checking
 *  references against a known id list. Message strings match the
 *  `plan_has_spec_ids` gate exactly. */
export function validatePlanBinding(
  tasks: TaskBinding[],
  knownSpecIds?: string[],
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (tasks.length === 0) {
    return { ok: false, errors: ['plan has no tasks'] };
  }
  for (const [i, task] of tasks.entries()) {
    // M3 fix: malformed entries (null, non-object, missing spec_ids) are
    // reported as validation errors — docs/specs/03 requires rejection,
    // not a TypeError crash.
    const label =
      task !== null && typeof task === 'object' && typeof task.task_id === 'string'
        ? task.task_id
        : `#${i}`;
    if (
      task === null ||
      typeof task !== 'object' ||
      !Array.isArray((task as TaskBinding).spec_ids)
    ) {
      errors.push(
        `task ${label} is malformed — expected an object with a string task_id, title, files[], spec_ids[], verification[]`,
      );
      continue;
    }
    if (task.spec_ids.length === 0) {
      errors.push(`task ${task.task_id} has no spec ids`);
      continue;
    }
    if (knownSpecIds) {
      for (const specId of task.spec_ids) {
        if (!knownSpecIds.includes(specId)) {
          errors.push(`task ${task.task_id} references unknown spec ${specId}`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}