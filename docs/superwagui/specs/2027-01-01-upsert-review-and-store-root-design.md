# superwagui — Fix: upsert review duplication & `--store` root fail-fast

Status: **Approved** by Nowng, 2027-01-01.
Date: 2027-01-01

Two agent-reported issues, both empirically reproduced against HEAD (`bffdedd`):

1. `swg_spec_upsert` duplicates review entries when an agent round-trips a fetched
   node (get → edit → upsert). Duplicates persist into the spec `.md` on disk.
2. `spwg verify --store <specs-subdir>` fails with its corrective hint buried in the
   JSON report, and leaves a dirty nested `.superwagui/session.json` at the wrong root.

## Intent and why

**Issue 1.** `SpecStore.upsert` (`packages/spec-core/src/store/store.ts:382-390`)
computes the persisted review history as
`[...existing.review, ...parsed.review, newEvent]` — a pure append with no
deduplication. The natural agent flow fetches a node (which includes its full
`review` history), edits it, and upserts the same object back; the fetched
history is then appended on top of itself, so every event is duplicated.
Reproduced: after create → 1 review entry; after one round-trip upsert with a
note → 3 entries with the `create` event duplicated, and the duplicate is
persisted to `requirements/<id>.md` on disk. Nothing documents the append
semantics: the tool description (`packages/spec-mcp/src/server.ts:206`) only says
"Idempotent per id", and the exposed `SpecNodeSchema` (W-5) actively teaches
callers to send `review` back. The reporter had to hand-edit the `.md` to clean up.

**Issue 2.** `SpecStore.open` requires the project root (the directory containing
`.superwagui/`; `store.ts:138-145`). Passing the specs subdirectory makes every
store-opening command fail. For `verify`, the corrective hint ("pass the project
root …") only appears in the stdout JSON report's gate `detail` after a full run;
stderr carries only an unrelated soft session warning. Worse,
`packages/orchestration/src/cli.ts:651-653` unconditionally runs
`pipeline.recordVerification(report); pipeline.save(sessionPath)` — so a verify
run against a wrong root writes a brand-new nested
`<store>/.superwagui/session.json` containing gate results (reproduced), which
subsequent commands at that root will load as pipeline state. The same trap
exists for every command accepting `--store`.

## Goals

1. Update semantics are round-trip safe: upserting a fetched node back with edits
   appends exactly one store-generated review event; no duplicates on disk.
2. An explicit `--store` pointing at a non-root subdirectory of a project fails
   fast (exit 2) with a targeted stderr hint naming the correct root — before any
   writes, session loads, or gate runs.
3. `verify` never creates or modifies a session file when its store could not be
   opened.

## Non-goals

- No deduplication of equal review tuples. (`at` is date-only, so
  same-day/same-actor/same-action events are legitimately distinct; content-based
  dedup would silently drop real history.)
- No changes to `transition()` / `note()` / `link()` semantics — they already
  append only their own events.
- No change to the create path: an incoming `review` array remains the initial
  history (seed/import flows rely on it, `docs/specs/11-REVERSE-PATH.md:88`).
- No new MCP tools and no tool-surface changes — description text only.
- Not rewriting the soft session warning wording; fail-fast makes it moot for
  wrong roots.

## Constraints

- Zero-npm-dependency CLI bundle stays zero-dependency.
- `spec-core` is vendored ("Logic unmodified" per its package.json), but prior
  releases already modified it surgically (e.g. v1.8 `repair.ts`) — keep the
  change minimal and in the same spirit.
- Existing tests must keep passing (root `vitest run` + per-package typecheck).
- CLI exit-code conventions: usage errors exit 2, runtime failures exit 1.

## Approaches

**Issue 1**

- **A (chosen): store owns the review history.** On update, ignore any incoming
  `node.review`; append only the store-generated event. Manual events go through
  `swg_spec_note` / `spwg review` flows, which already exist and append exactly
  one entry. Trade-off: a caller that intentionally injects review entries via
  upsert loses them on update — but the dedicated append tools are the documented
  path, and the schema exposure (W-5) was teaching the broken pattern.
- B: keep the append, document it loudly. Rejected: the trap remains for every
  future agent; the schema still teaches round-tripping.
- C: dedup equal `(at, by, action, note)` tuples. Rejected: `at` is date-only;
  legitimate same-day events would be dropped.

**Issue 2**

- **Chosen: shared fail-fast root validation for all `--store` commands**, plus
  the `verify` save guard. The trap is identical in `status`, `advance`,
  `override`, `record`, `plan`, `review`, `seed`, `coverage`, `dossier`,
  `doctor`, `repair` — fixing only `verify` leaves it everywhere else.
- Rejected: verify-only fix (reporter's literal ask, but too narrow).

## Design

### 1. spec-core: review ownership in `upsert` (`store.ts`)

- Update path persisted review: `[...existing.node.review, updateEvent]` —
  drop `...parsed.review`.
- Create path unchanged: `[...parsed.review, createEvent]`.
- Transition gate context in `upsert`: use `[...existing.node.review,
  transitionEvent]` instead of `[...parsed.review, transitionEvent]`.
  Behaviorally identical — `canTransition` only checks `review.length === 0`
  for superseded/deleted (`packages/spec-core/src/store/state-machine.ts:47`),
  and the appended event guarantees ≥1 — but principled: gates never consume
  caller-supplied history.

### 2. Documentation: state the semantics where callers read them

- `packages/spec-mcp/src/server.ts:206` description and `README.md:135` line:
  review history is store-owned; on update, an incoming `review` array is
  ignored; append events with `swg_spec_note`.
- `docs/specs/03-CORE-WORKFLOW.md` (near the `swg_spec_upsert` listing at :93):
  one line on update semantics.
- `packages/skills/spwg-bind-design-to-specs/SKILL.md:48-50` stays correct as-is
  (create path). No other skill changes.

### 3. CLI: fail-fast store-root validation

- One shared helper (placement: `cli.ts` local vs `app-service/discovery.ts` —
  builder's call; the pure "nearest ancestor with `.superwagui`" lookup belongs
  next to `discoverProjectRoot` in `discovery.ts`): applies to **explicit**
  `--store <path>` only (a discovered/default root is never rejected):
  - `<path>/.superwagui` exists → pass through unchanged.
  - Else walk ancestors; if an ancestor has the marker → exit 2, stderr:
    `--store <path> is not the project root — the spec store lives at
    <ancestor>/.superwagui/specs; pass <ancestor> (the directory containing
    .superwagui/)`. Wording is a suggestion, not an assertion (a monorepo
    subproject may deliberately want its own store — but the documented
    contract is that `--store` names a project root. Post-review correction:
    `runSeed` does pass `create: true` (`packages/orchestration/src/cli.ts`),
    so `seed --store <subdir>` inside a marked project previously bootstrapped
    a nested skeleton; fail-fast now rejects that invocation — spec-compliant,
    since every `--store` command inside a marked project exits 2 when the named
    path lacks its own `.superwagui` (a path with no marker ancestor anywhere
    fails later, exit 1, via `openStoreOrExit`). Workaround
    for a deliberate nested store: `mkdir -p <subdir>/.superwagui/specs`
    first, which satisfies the marker check.)
  - Else pass through; `SpecStore.open`'s existing "not a store" error stands
    (no better hint exists).
- Wire into every command that consumes `--store` (lines listed in
  `cli.ts`: status, advance, override, verify, record, plan, review, seed,
  coverage, dossier, doctor, repair — see the flag-consumption sites).
- `verify` save guard: when `SpecStore.open` fails, skip
  `recordVerification`/`save` and say so on stderr; the stdout JSON report
  remains the run's source of truth. Belt-and-braces alongside fail-fast for
  other open failures (corrupt store, permissions).

### 4. Tests (TDD)

- spec-core store tests:
  - round-trip update (fetched node + note) appends exactly one event, no
    duplicate in the persisted `.md`;
  - create preserves an incoming initial `review` array;
  - update ignores freshly-added incoming review entries (the `note()` path is
    the documented way to append);
  - superseded/deleted transitions via `upsert` still enforce the successor-edge
    and review-presence gates.
- orchestration CLI tests:
  - wrong `--store` (specs subdirectory of a valid root) → exit 2, targeted
    stderr hint, and no `session.json` written anywhere;
  - correct root unaffected;
  - `verify` with an unopenable store does not create/modify a session file.
- Full suite: root `vitest run` + per-package `typecheck`.

## What's left for the builder

- Exact helper placement/signature; ancestor-walk edge cases (path deeper than
  `specs/`, `--store` equal to the root, trailing slashes).
- Whether `plan coverage` and `dossier` share the helper as-is or need a
  per-command message tweak.
- Exact stderr wording beyond the sketch above.