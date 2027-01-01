import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpecNode } from "../../models/index.js";
import { computeDigest } from "../../verify/digest.js";
import { SpecStore, SpecStoreError } from "../store.js";

/**
 * Review-history ownership in upsert (spec upsert.review-store-owned).
 *
 * Update path: the store persists its own history plus only the event it
 * generates for that call; an incoming `review` array is ignored.
 * Create path: an incoming `review` array is preserved as initial history.
 */
let storeRoot: string;
let sourceRoot: string;
let store: SpecStore;

beforeEach(() => {
  storeRoot = mkdtempSync(join(tmpdir(), "wagui-upsert-review-"));
  sourceRoot = mkdtempSync(join(tmpdir(), "wagui-upsrc-"));
  store = SpecStore.open(storeRoot, { sourceRoot, create: true });
});
afterEach(() => {
  store.close();
  rmSync(storeRoot, { recursive: true, force: true });
  rmSync(sourceRoot, { recursive: true, force: true });
});

const ID = "req.review-ownership";

const NODE = (over: Partial<SpecNode>): SpecNode => ({
  id: ID,
  type: "requirement",
  ears: null,
  status: "generated",
  nature: "technical",
  origin: "explicit",
  confidence: 0.5,
  title: "Review ownership",
  sources: [],
  edges: [],
  review: [],
  ...over,
});

describe("upsert review ownership", () => {
  it("update ignores the caller-supplied review array and appends exactly one store event", () => {
    const initial = { at: "2026-12-31", by: "seed", action: "note" as const, note: "seeded initial history" };
    expect(store.upsert(NODE({ review: [initial] })).created).toBe(true);

    // Round-trip: fetch the stored node, edit it, upsert it back — the pattern
    // callers (and the old MCP schema description) taught.
    const fetched = store.get(ID);
    expect(fetched).not.toBeNull();
    store.upsert({ ...fetched!, title: "Edited title" }, { by: "tester", note: "title edit" });

    // Hand-derived expectation: the create path kept [initial, createEvent];
    // the update must append exactly one edit event — the incoming copy of
    // [initial, createEvent] must not be merged in again.
    const after = store.get(ID)!;
    expect(after.review.map((e) => e.action)).toEqual(["note", "create", "edit"]);
    expect(after.review).toHaveLength(3);
    expect(after.review[2]).toMatchObject({ by: "tester", note: "title edit" });
  });

  it("create preserves the caller-supplied review array as initial history", () => {
    // Spec clause: seed/import flows supply the initial history on create.
    // Guards the fix against dropping it (e.g. replacing the create branch
    // with an update-only computation).
    const initial = { at: "2026-12-31", by: "seed", action: "note" as const, note: "seeded" };
    expect(store.upsert(NODE({ review: [initial] })).created).toBe(true);

    const node = store.get(ID)!;
    expect(node.review).toHaveLength(2);
    expect(node.review[0]).toMatchObject(initial);
    expect(node.review[1].action).toBe("create");
  });

  it("persists the de-duplicated review history to the markdown layer", () => {
    const initial = { at: "2026-12-31", by: "seed", action: "note" as const };
    store.upsert(NODE({ review: [initial] }));
    const fetched = store.get(ID)!;
    store.upsert({ ...fetched, title: "Edited" }, { by: "tester", note: "n" });

    // Reopen from disk in a fresh store: the .md file — not just in-memory
    // state — must carry exactly [note, create, edit].
    const reloaded = SpecStore.open(storeRoot, { sourceRoot, create: false });
    try {
      const node = reloaded.get(ID)!;
      expect(node.review.map((e) => e.action)).toEqual(["note", "create", "edit"]);
      expect(node.review).toHaveLength(3);
    } finally {
      reloaded.close();
    }
  });
});

describe("superseded gate via upsert (design §4)", () => {
  // The review-presence half of the gate (`missing_review_event`) is
  // unreachable through upsert by construction: the store appends its own
  // transition event to the review history before evaluating the gate, so
  // review.length >= 1 always holds on this path. These tests pin the
  // successor-edge half (spec upsert.gate-uses-store-history).
  beforeEach(() => {
    writeFileSync(join(sourceRoot, "target.c"), "line one\nline two\n");
  });

  const verified = () => ({
    path: "target.c",
    startLine: 1,
    endLine: 2,
    digest: computeDigest(join(sourceRoot, "target.c"), 1, 2),
    certainty: "static" as const,
  });

  it("rejects upsert to superseded without a supersedes edge", () => {
    store.upsert(NODE({ status: "under_review", sources: [verified()] }));
    store.transition(ID, "confirmed");
    const toSupersede = () =>
      store.upsert({ ...store.get(ID)!, status: "superseded" }, { by: "tester", note: "replace" });
    expect(toSupersede).toThrow(SpecStoreError);
    expect(toSupersede).toThrow(/missing_successor_edge/);
  });

  it("accepts upsert to superseded once a supersedes edge exists", () => {
    store.upsert(NODE({ status: "under_review", sources: [verified()] }));
    store.transition(ID, "confirmed");
    store.upsert(NODE({ id: "req.repl", title: "Replacement" }));
    store.link(ID, { type: "supersedes", to: "req.repl" });
    store.upsert({ ...store.get(ID)!, status: "superseded" }, { by: "tester", note: "replaced" });
    expect(store.get(ID)!.status).toBe("superseded");
  });
});