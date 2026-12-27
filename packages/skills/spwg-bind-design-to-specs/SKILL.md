---
name: spwg-bind-design-to-specs
description: Create spec nodes from an approved Design document and produce spec_ids[]. Use when the pipeline enters SPEC_BINDING, or when the user asks to bind a design into the wagui spec store.
---

# spwg-bind-design-to-specs

Map approved Design content into wagui spec nodes, write them into the Spec Store
through the MCP `swg_*` tools, and produce the `spec_ids[]` that the subsequent
PLANNING phase needs.

Enforcement is dual-track (docs/specs/05 §5.8.0.4): **the hard track** is
code-level rejection by CLI validation and the MCP store; **the soft track** is
the rule reminders from this skill and the bootstrap. pi cannot physically block
while the agent is writing, so a "completion declaration" must pass through a
check that can reject.

## When to trigger
- The pipeline enters `SPEC_BINDING` (the `has_approved_design` gate has passed).
- The user asks to bind a design document into the spec store.
- `spwg-plan-with-specs` needs `spec_ids[]` but none has been produced yet.

## Inputs
- An approved Design Document (content or path).
- The Spec Store root (optional; default `<project>/.superwagui/specs`).

## How to run

1. **Map drafts**: read the Design; every major behavior/component maps to at
   least one spec draft (mapping suggestions in docs/specs/05 §5.6). Spec ids use
   dot-separated stable naming, e.g. `auth.login.session-created`; the format must
   match `/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/` (all lowercase, segments of
   letters/digits/hyphens).
2. **Hard-track validation (do not skip)**: write all drafts as a single JSON
   array file (e.g. `/tmp/spwg-drafts.json`), each element carrying `id`, `title`,
   and optionally `type`/`nature`/`origin`/`confidence`/`ears`/`body`, then run:
   ```bash
   pi spwg validate-specs /tmp/spwg-drafts.json
   ```
   Only continue on exit 0; on exit 1 you must fix the errors first (printed one
   per line) — **do not continue**.
   Note: at the bind phase the status can only be `generated` or `under_review`;
   `confirmed` will be rejected — it can only be reached by a store transition
   after implementation is complete and real code citations are added (forward
   path rule, docs/specs/05 §5.8.0.3).
3. **Write to the store (MCP)**: after validation passes:
   - `swg_store_open` (root = Spec Store root).
   - For each draft, `swg_spec_upsert`: `node` uses the NormalizedSpec shape
     corresponding to the CLI output (`id`/`title`/`type`/`nature`/`origin`/
     `confidence`/`status`/`sources: []`/`edges: []`/`review: []`), `body` holds
     the EARS statement, `note` marks the source design.
     The `node` shape is enforced by `SpecNodeSchema` and is visible in the
     tool's `inputSchema` (tools/list) — build the node against that schema
     instead of guessing. Watch the two fields LLMs most often get wrong:
     `ears` is `null` or one of the five pattern names
     (`ubiquitous`/`event`/`state`/`unwanted`/`optional`) — never a full
     sentence (the sentence goes in `body`); `status` must be `generated` or
     `under_review` at bind time.
   - Create typed edges between related specs with `swg_spec_link` (type must be
     one of `satisfies`, `tested_by`, `supersedes`, `derives_from`,
     `related_to`; specs commonly use `satisfies`).
4. **Read-back confirmation**: `swg_spec_get` per id to confirm every id exists
   in the store. Tool selection: `swg_spec_query` is the structured filter
   (status/type/nature listings); `swg_spec_search` is full-text discovery —
   use query for attribute-based listing, search for word-based lookup.

## Outputs
- `spec_ids: string[]` (all spec ids created/updated in this run).
- A one-line summary per spec: `id`, `title`, `status`.
- The Spec Store root path.

## Failure behavior
- `validate-specs` fails (exit 1): list all errors and fix suggestions (id
  format, status, confidence, duplicate ids), fix and re-run until exit 0.
- MCP failure (store not open, upsert rejected by the store, query finds no id):
  report the error message verbatim; do not silently skip or fake success.
- The Design content is insufficient to map to any spec: report "the design has
  no bindable behavior"; do not produce an empty `spec_ids[]` pretending
  completion.

## Hand-off
Hand `spec_ids[]` to `spwg-plan-with-specs`; gate semantics in
`docs/specs/06-AUTOMATION-AND-HOOKS.md`; store lifecycle in
`docs/specs/05-SPEC-STORE-INTEGRATION.md`.