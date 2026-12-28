import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpecNode } from "../../models/index.js";
import { computeDigest } from "../../verify/digest.js";
import { readEvents } from "../events.js";
import { SpecStore, SpecStoreError, specsDirFor } from "../store.js";

const FIXTURE_SRC = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "store-src");

let storeRoot: string;
let sourceRoot: string;
let store: SpecStore;

beforeEach(() => {
  storeRoot = mkdtempSync(join(tmpdir(), "wagui-store-"));
  sourceRoot = mkdtempSync(join(tmpdir(), "wagui-src-"));
  cpSync(FIXTURE_SRC, sourceRoot, { recursive: true });
  store = SpecStore.open(storeRoot, { sourceRoot, create: true });
});
afterEach(() => {
  store.close();
  rmSync(storeRoot, { recursive: true, force: true });
  rmSync(sourceRoot, { recursive: true, force: true });
});

const NODE = (over: Partial<SpecNode>): SpecNode => ({
  id: "req.demo",
  type: "requirement",
  ears: null,
  status: "generated",
  nature: "technical",
  origin: "explicit",
  confidence: 0.5,
  title: "Demo requirement",
  sources: [],
  edges: [],
  review: [],
  ...over,
});

const goodSource = () => ({
  path: "target.c",
  startLine: 1,
  endLine: 2,
  digest: computeDigest(join(sourceRoot, "target.c"), 1, 2),
  certainty: "static" as const,
});

describe("SpecStore", () => {
  it("refuses to create a skeleton on a fresh dir by default", () => {
    const fresh = mkdtempSync(join(tmpdir(), "wagui-store-fresh-"));
    try {
      expect(() => SpecStore.open(fresh)).toThrow(SpecStoreError);
      expect(() => SpecStore.open(fresh)).toThrow(/not a store.*\.superwagui\/specs/s);
      expect(existsSync(join(fresh, ".superwagui", "specs"))).toBe(false);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it("creates the skeleton when create:true is passed", () => {
    const fresh = mkdtempSync(join(tmpdir(), "wagui-store-create-"));
    try {
      const s = SpecStore.open(fresh, { create: true });
      expect(existsSync(join(fresh, ".superwagui", "specs", "requirements"))).toBe(true);
      s.close();
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it("opens an existing store dir by default", () => {
    // `store` from beforeEach was opened with create:true semantics gone —
    // re-open the same root without flags; specs/ now exists.
    const again = SpecStore.open(storeRoot, { sourceRoot });
    expect(again.list()).toBeDefined();
    again.close();
  });

  it("creates spec files and events on upsert", () => {
    const { created } = store.upsert(NODE({}));
    expect(created).toBe(true);
    expect(existsSync(join(store.root, ".superwagui/specs/requirements/req.demo.md"))).toBe(true);
    expect(
      readEvents(join(store.root, ".superwagui/specs/_meta/events.jsonl")).filter((e) => e.specId === "req.demo"),
    ).toHaveLength(1);
    expect(store.get("req.demo")!.review[0].action).toBe("create");
  });

  it("re-upserting the same id updates without duplicating (idempotent rerun)", () => {
    store.upsert(NODE({}));
    const r = store.upsert(NODE({ title: "New title" }));
    expect(r.created).toBe(false);
    expect(store.get("req.demo")!.title).toBe("New title");
    expect(store.get("req.demo")!.review).toHaveLength(2);
  });

  it("rejects edges to unknown ids", () => {
    expect(() => store.upsert(NODE({ edges: [{ type: "satisfies", to: "req.ghost" }] }))).toThrow(SpecStoreError);
    expect(() => store.upsert(NODE({ edges: [{ type: "satisfies", to: "req.ghost" }] }))).toThrow(/unknown edge target/);
  });

  it("rejects confirmed without verified sources and accepts with them", () => {
    expect(() => store.upsert(NODE({ status: "confirmed", sources: [] }))).toThrow(
      /unverified_sources|no_sources|transition_rejected/i,
    );
    store.upsert(NODE({ status: "under_review", sources: [goodSource()] }));
    store.transition("req.demo", "confirmed");
    expect(store.get("req.demo")!.status).toBe("confirmed");
  });

  it("enforces the state machine on transition", () => {
    store.upsert(NODE({}));
    expect(() => store.transition("req.demo", "confirmed")).toThrow(SpecStoreError);
    store.transition("req.demo", "under_review");
    expect(store.get("req.demo")!.status).toBe("under_review");
  });

  it("requires successor edge + review for superseded", () => {
    store.upsert(NODE({ status: "under_review", sources: [goodSource()] }));
    store.transition("req.demo", "confirmed");
    store.upsert(NODE({ id: "req.repl", title: "Replacement" }));
    expect(() => store.transition("req.demo", "superseded", { note: "replaced" })).toThrow(SpecStoreError);
    store.link("req.demo", { type: "supersedes", to: "req.repl" });
    store.transition("req.demo", "superseded", { note: "replaced" });
    expect(store.get("req.demo")!.status).toBe("superseded");
  });

  it("query fallback: deleting index.db changes nothing observable", () => {
    store.upsert(NODE({ id: "req.a" }));
    store.upsert(NODE({ id: "req.b" }));
    store.upsert(NODE({ id: "req.c" }));
    const before = store.query({ status: ["generated"] }).map((n) => n.id);
    expect(before).toEqual(["req.a", "req.b", "req.c"]);
    expect(store.search("Demo").map((n) => n.id)).toEqual(["req.a", "req.b", "req.c"]);
    store.rebuildIndex();
    expect(store.query({ status: ["generated"] }).map((n) => n.id)).toEqual(before);
    rmSync(join(store.root, ".superwagui/specs/_meta/index.db"));
    expect(store.query({ status: ["generated"] }).map((n) => n.id)).toEqual(before);
    expect(store.search("Demo").map((n) => n.id)).toEqual(["req.a", "req.b", "req.c"]);
  });

  it("counts report unknown separately and never filter it", () => {
    store.upsert(NODE({ id: "req.k1" }));
    store.upsert(NODE({ id: "unknown.demo", status: "unknown", title: "no evidence yet" }));
    const c = store.counts();
    expect(c.total).toBe(2);
    expect(c.byStatus.unknown).toBe(1);
    expect(c.unknownCount).toBe(1);
    expect(Object.keys(c.byStatus)).toEqual(
      expect.arrayContaining(["generated", "under_review", "confirmed", "superseded", "deleted", "unknown"]),
    );
    expect(store.query({}).map((n) => n.id)).toContain("unknown.demo");
  });

  it("leaves no temp files behind after upserts", () => {
    store.upsert(NODE({ id: "req.t1" }));
    store.upsert(NODE({ id: "req.t2" }));
    store.upsert(NODE({ id: "req.t1", title: "Updated" }));
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
      );
    const files = walk(join(store.root, ".superwagui", "specs"));
    expect(files.filter((f) => f.includes(".tmp-"))).toEqual([]);
    expect(readFileSync(join(store.root, ".superwagui/specs/requirements/req.t1.md"), "utf-8")).toContain("Updated");
  });
});

describe("sourceRoot persistence (W-2)", () => {
  it("persists an explicit sourceRoot and a later bare open remembers it", () => {
    // `store` from beforeEach was opened with an explicit sourceRoot, so
    // specs/_meta/store.json now records it; a bare open must reuse it.
    const again = SpecStore.open(storeRoot);
    try {
      expect(again.sourceRoot).toBe(sourceRoot);
      expect(again.sourceRootOrigin).toBe("persisted");
    } finally {
      again.close();
    }
  });

  it("defaults to root when nothing was ever persisted", () => {
    const fresh = mkdtempSync(join(tmpdir(), "wagui-store-nopersist-"));
    try {
      const s = SpecStore.open(fresh, { create: true });
      expect(s.sourceRoot).toBe(fresh);
      expect(s.sourceRootOrigin).toBe("root");
      s.close();
      const s2 = SpecStore.open(fresh);
      expect(s2.sourceRoot).toBe(fresh);
      expect(s2.sourceRootOrigin).toBe("root");
      s2.close();
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it("prefers an explicit sourceRoot over the persisted one and updates the record", () => {
    const other = mkdtempSync(join(tmpdir(), "wagui-store-other-"));
    try {
      const s = SpecStore.open(storeRoot, { sourceRoot: other });
      expect(s.sourceRoot).toBe(other);
      expect(s.sourceRootOrigin).toBe("explicit");
      s.close();
      const s2 = SpecStore.open(storeRoot);
      expect(s2.sourceRoot).toBe(other);
      expect(s2.sourceRootOrigin).toBe("persisted");
      s2.close();
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("fails loudly when the persisted sourceRoot path is missing", () => {
    rmSync(sourceRoot, { recursive: true, force: true });
    try {
      expect(() => SpecStore.open(storeRoot)).toThrow(SpecStoreError);
      expect(() => SpecStore.open(storeRoot)).toThrow(/persisted sourceRoot does not exist/);
      // An explicit sourceRoot re-points the store and recovers from the bad record.
      const src2 = mkdtempSync(join(tmpdir(), "wagui-store-recover-"));
      const s = SpecStore.open(storeRoot, { sourceRoot: src2 });
      expect(s.sourceRootOrigin).toBe("explicit");
      s.close();
      rmSync(src2, { recursive: true, force: true });
    } finally {
      rmSync(sourceRoot, { recursive: true, force: true });
    }
  });

  it("records a source_root_set event when the persisted value changes", () => {
    const other = mkdtempSync(join(tmpdir(), "wagui-store-ev-"));
    try {
      const s = SpecStore.open(storeRoot, { sourceRoot: other });
      s.close();
      const events = readEvents(join(storeRoot, ".superwagui", "specs", "_meta", "events.jsonl"));
      const last = events.filter((e) => e.action === "source_root_set").at(-1);
      expect(last).toBeDefined();
      expect(last?.specId).toBe("(store)");
      expect(last?.note).toContain(other);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe("store path convention (v1-2.ws3)", () => {
  it("specsDirFor resolves <projectRoot>/.superwagui/specs", () => {
    expect(specsDirFor("/repo")).toBe(join("/repo", ".superwagui", "specs"));
  });

  it("open(create:true) creates .superwagui/specs and never <root>/specs", () => {
    const fresh = mkdtempSync(join(tmpdir(), "wagui-store-ws3-"));
    try {
      const s = SpecStore.open(fresh, { create: true });
      expect(existsSync(join(fresh, ".superwagui", "specs", "requirements"))).toBe(true);
      expect(existsSync(join(fresh, "specs"))).toBe(false);
      expect(s.root).toBe(fresh);
      s.upsert(NODE({}));
      expect(existsSync(join(fresh, ".superwagui", "specs", "requirements", "req.demo.md"))).toBe(true);
      s.close();
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it("rejects the legacy <root>/specs layout with a hint at .superwagui/specs", () => {
    const legacy = mkdtempSync(join(tmpdir(), "wagui-store-legacy-"));
    try {
      mkdirSync(join(legacy, "specs", "requirements"), { recursive: true });
      expect(() => SpecStore.open(legacy)).toThrow(/not a store/);
      expect(() => SpecStore.open(legacy)).toThrow(/\.superwagui\/specs/);
      expect(existsSync(join(legacy, ".superwagui"))).toBe(false); // never auto-created
    } finally {
      rmSync(legacy, { recursive: true, force: true });
    }
  });
});

describe("v1.8 WS2 — derived index reuse + fallback", () => {
  const indexPath = (root: string) => join(root, ".superwagui", "specs", "_meta", "index.db");

  it("reuses a fresh index.db across open() and reports indexState=loaded", () => {
    store.upsert(NODE({ id: "req.a", title: "Alpha" }));
    store.upsert(NODE({ id: "req.b", title: "Beta" }));
    store.rebuildIndex();
    expect(existsSync(indexPath(storeRoot))).toBe(true);
    store.close();

    const reopened = SpecStore.open(storeRoot);
    try {
      expect(reopened.indexState).toEqual({ state: "loaded" });
      expect(reopened.query({ status: ["generated"] }).map((n) => n.id).sort()).toEqual(["req.a", "req.b"]);
    } finally {
      reopened.close();
    }
  });

  it("falls back when index.db is stale (spec files newer) and query stays correct", () => {
    store.upsert(NODE({ id: "req.a", title: "Alpha" }));
    store.upsert(NODE({ id: "req.b", title: "Beta" }));
    store.rebuildIndex();
    store.close();

    // Make the spec files newer than the index so the freshness guard trips.
    const reqDir = join(storeRoot, ".superwagui", "specs", "requirements");
    const future = new Date(Date.now() + 60_000);
    for (const name of readdirSync(reqDir)) {
      if (name.endsWith(".md")) utimesSync(join(reqDir, name), future, future);
    }

    const reopened = SpecStore.open(storeRoot);
    try {
      expect(reopened.indexState?.state).toBe("fallback");
      expect(reopened.indexState?.state === "fallback" && reopened.indexState.reason).toMatch(/stale/);
      // Fallback scan must still return correct results.
      expect(reopened.query({ status: ["generated"] }).map((n) => n.id).sort()).toEqual(["req.a", "req.b"]);
    } finally {
      reopened.close();
    }
  });

  it("falls back with a reason when no index.db exists, and query still works", () => {
    store.upsert(NODE({ id: "req.a", title: "Alpha" }));
    store.upsert(NODE({ id: "req.b", title: "Beta" }));
    // No rebuildIndex() -> no index.db.
    expect(existsSync(indexPath(storeRoot))).toBe(false);
    expect(store.indexState?.state).toBe("fallback");
    expect(store.indexState?.state === "fallback" && store.indexState.reason).toMatch(/no index\.db/);
    expect(store.query({ status: ["generated"] }).map((n) => n.id).sort()).toEqual(["req.a", "req.b"]);
  });

  it("query/search results are identical whether the index is loaded or not", () => {
    store.upsert(NODE({ id: "req.a", title: "Alpha requirement" }));
    store.upsert(NODE({ id: "req.b", title: "Beta requirement" }));
    store.upsert(NODE({ id: "req.c", title: "Gamma design" }));
    const scanQuery = store.query({ status: ["generated"] }).map((n) => n.id).sort();
    const scanSearch = store.search("requirement").map((n) => n.id).sort();

    store.rebuildIndex();
    store.close();
    const reopened = SpecStore.open(storeRoot);
    try {
      expect(reopened.indexState).toEqual({ state: "loaded" });
      expect(reopened.query({ status: ["generated"] }).map((n) => n.id).sort()).toEqual(scanQuery);
      expect(reopened.search("requirement").map((n) => n.id).sort()).toEqual(scanSearch);
    } finally {
      reopened.close();
    }
  });
});