import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SpecStore } from "../store.js";
import { diagnoseSpecFile, repairSpecStore } from "../repair.js";

let storeRoot: string;
let specsDir: string;
let store: SpecStore;

const VALID_FRONT = `---
id: req.demo
type: requirement
ears: null
status: generated
nature: technical
origin: explicit
confidence: 0.5
title: Demo requirement
sources: []
edges: []
review: []
---

Demo body.
`;

const MISSING_ID_FRONT = `---
type: requirement
ears: null
status: generated
nature: technical
origin: explicit
confidence: 0.5
title: No id requirement
sources: []
edges: []
review: []
---

Body without id.
`;

function writeSpec(rel: string, content: string): string {
  const abs = join(specsDir, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content, "utf-8");
  return abs;
}

beforeEach(() => {
  storeRoot = mkdtempSync(join(tmpdir(), "wagui-repair-"));
  specsDir = join(storeRoot, ".superwagui", "specs");
  mkdirSync(join(specsDir, "requirements"), { recursive: true });
  store = SpecStore.open(storeRoot, { create: true });
});
afterEach(() => {
  store.close();
  rmSync(storeRoot, { recursive: true, force: true });
});

describe("B2 skip-and-warn loader", () => {
  it("loads valid specs and skips malformed ones with a warning instead of throwing", () => {
    writeSpec("requirements/req.demo.md", VALID_FRONT);
    const badPath = writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);

    // Re-open so ensureLoaded runs over the newly written files.
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    // The valid spec is present; the malformed one is skipped, not fatal.
    expect(store.get("req.demo")).toBeDefined();
    expect(store.get("req.bad")).toBeFalsy();
    expect(store.loadWarnings).toHaveLength(1);
    expect(store.loadWarnings[0]?.path).toBe(badPath);
    expect(store.loadWarnings[0]?.reason).toMatch(/id/i);
  });

  it("does not poison the rest of the store when one file is malformed", () => {
    writeSpec("requirements/req.demo.md", VALID_FRONT);
    writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    // Other operations still work despite the warning.
    expect(store.list()).toHaveLength(1);
    expect(store.loadWarnings).toHaveLength(1);
  });
});

describe("repairSpecStore", () => {
  it("dry-run (fix=false) reports a fixable missing-id issue without changing the file", () => {
    const badPath = writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: false });
    expect(report.scanned).toBe(1);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.fixable).toBe(true);
    expect(report.issues[0]?.path).toBe(badPath);
    expect(report.repaired).toHaveLength(0);
    expect(report.remaining).toHaveLength(1);
    // File untouched.
    expect(readFileSync(badPath, "utf-8")).toContain("title: No id requirement");
    expect(readFileSync(badPath, "utf-8")).not.toMatch(/^id:/m);
  });

  it("fix=true derives the id from the filename and reloads the store clean", () => {
    const badPath = writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.repaired).toEqual([badPath]);
    expect(report.remaining).toHaveLength(0);

    // File now carries the derived id and still has its body.
    const fixed = readFileSync(badPath, "utf-8");
    expect(fixed).toMatch(/^id: req\.bad$/m);
    expect(fixed).toContain("Body without id.");

    // Store reloaded: the spec is now readable and warnings are gone.
    expect(store.loadWarnings).toHaveLength(0);
    expect(store.get("req.bad")).toBeDefined();
    expect(store.get("req.bad")?.title).toBe("No id requirement");
  });

  it("reports non-fixable problems (missing frontmatter) and leaves them alone", () => {
    const badPath = writeSpec("requirements/req.nofm.md", "just some text, no frontmatter\n");
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.fixable).toBe(false);
    expect(report.repaired).toHaveLength(0);
    expect(report.remaining).toHaveLength(1);
    expect(readFileSync(badPath, "utf-8")).toBe("just some text, no frontmatter\n");
  });

  it("does not auto-fix a schema violation that is not a missing id", () => {
    // confidence out of range — a real schema violation, not a missing id.
    const bad = VALID_FRONT.replace("confidence: 0.5", "confidence: 5");
    const badPath = writeSpec("requirements/req.conf.md", bad);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.fixable).toBe(false);
    expect(report.repaired).toHaveLength(0);
    expect(readFileSync(badPath, "utf-8")).toContain("confidence: 5");
  });

  it("returns an empty report for a clean store", () => {
    writeSpec("requirements/req.demo.md", VALID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.scanned).toBe(0);
    expect(report.issues).toHaveLength(0);
    expect(report.repaired).toHaveLength(0);
  });
});

describe("diagnoseSpecFile", () => {
  it("returns null for a valid file", () => {
    const path = writeSpec("requirements/req.demo.md", VALID_FRONT);
    expect(diagnoseSpecFile(path)).toBeNull();
  });

  it("flags a missing id as fixable", () => {
    const path = writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    const issue = diagnoseSpecFile(path);
    expect(issue).not.toBeNull();
    expect(issue?.fixable).toBe(true);
    expect(issue?.suggestion).toMatch(/req\.bad/);
  });
});

describe("v1.8 WS3 — repair fast path (fingerprint + cache)", () => {
  it("unchanged store: a second repair on a fresh store returns the cached report", () => {
    writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const first = repairSpecStore(store, { fix: false });
    expect(first.scanned).toBe(1);
    expect(first.issues).toHaveLength(1);

    // Fresh store instance — simulates a new `spwg repair` process. The spec
    // tree is unchanged, so the fingerprint matches and the fast path serves
    // the cached report without rescanning.
    store.close();
    store = SpecStore.open(storeRoot, { create: true });
    const second = repairSpecStore(store, { fix: false });

    expect(second.scanned).toBe(first.scanned);
    expect(second.issues).toEqual(first.issues);
    expect(second.repaired).toEqual([]);
    expect(second.remaining).toEqual(first.remaining);

    // The cache file records the fingerprint + fix mode.
    const cachePath = join(specsDir, "_meta", "repair-cache.json");
    expect(existsSync(cachePath)).toBe(true);
    const cache = JSON.parse(readFileSync(cachePath, "utf8")) as { fingerprint: string; fixMode: boolean };
    expect(typeof cache.fingerprint).toBe("string");
    expect(cache.fingerprint).toHaveLength(64); // sha256 hex
    expect(cache.fixMode).toBe(false);
  });

  it("fast path never reads loadWarnings (the full rescan is skipped)", () => {
    writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });
    repairSpecStore(store, { fix: false }); // populate the cache

    const specsDirPath = store.specsDir;
    store.close();

    // A mock store whose loadWarnings throws: if the fast path is taken it is
    // never touched; a cache miss would read it and blow up, failing the test.
    const mockStore = {
      specsDir: specsDirPath,
      get loadWarnings() {
        throw new Error("WS3 fast path must not read loadWarnings");
      },
    } as unknown as SpecStore;

    const report = repairSpecStore(mockStore, { fix: false });
    expect(report.repaired).toEqual([]);
    expect(report.scanned).toBe(1); // served from the cached report
  });

  it("changed store: adding a malformed file invalidates the cache and re-scans", () => {
    writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const first = repairSpecStore(store, { fix: false });
    expect(first.scanned).toBe(1);

    // Add a second malformed file — the fingerprint changes, forcing a full scan.
    writeSpec("requirements/req.bad2.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const second = repairSpecStore(store, { fix: false });
    expect(second.scanned).toBe(2);
    expect(second.issues).toHaveLength(2);
  });

  it("fix=true caches the post-fix state; a repeat run is a fast-path no-op", () => {
    writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const first = repairSpecStore(store, { fix: true });
    expect(first.repaired).toHaveLength(1);

    // Fresh store; the post-fix tree is unchanged → fast path, nothing new fixed.
    store.close();
    store = SpecStore.open(storeRoot, { create: true });
    const second = repairSpecStore(store, { fix: true });
    expect(second.repaired).toEqual([]);
    expect(second.issues).toHaveLength(0); // post-fix state is clean
  });

  it("degraded parse: skip-and-warn still holds across a cache-invalidating change", () => {
    writeSpec("requirements/req.bad.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    repairSpecStore(store, { fix: false });
    expect(store.loadWarnings).toHaveLength(1);

    writeSpec("requirements/req.bad2.md", MISSING_ID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });
    const second = repairSpecStore(store, { fix: false });

    expect(store.loadWarnings).toHaveLength(2);
    expect(second.scanned).toBe(2);
  });
});

describe("v1.8 WS6 — safe frontmatter normalization (T9/T10)", () => {
  it("auto-fixes a status case variant (Confirmed -> confirmed)", () => {
    const front = VALID_FRONT.replace("id: req.demo", "id: req.case").replace(
      "status: generated",
      "status: Confirmed",
    );
    const path = writeSpec("requirements/req.case.md", front);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.fixable).toBe(true);
    expect(report.repaired).toEqual([path]);
    expect(report.remaining).toHaveLength(0);

    const fixed = readFileSync(path, "utf-8");
    expect(fixed).toMatch(/^status: confirmed$/m);
    expect(store.get("req.case")).toBeDefined();
    expect(store.get("req.case")?.status).toBe("confirmed");
  });

  it("auto-fixes a status whitespace variant (' under_review ' -> under_review)", () => {
    const front = VALID_FRONT.replace("id: req.demo", "id: req.ws").replace(
      "status: generated",
      'status: " under_review "',
    );
    const path = writeSpec("requirements/req.ws.md", front);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues[0]?.fixable).toBe(true);
    expect(report.repaired).toEqual([path]);

    const fixed = readFileSync(path, "utf-8");
    expect(fixed).toMatch(/^status: under_review$/m);
    expect(store.get("req.ws")?.status).toBe("under_review");
  });

  it("auto-fixes leading/trailing whitespace in a constrained string field (id)", () => {
    const front = VALID_FRONT.replace("id: req.demo", 'id: " req.idws "');
    const path = writeSpec("requirements/req.idws.md", front);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues[0]?.fixable).toBe(true);
    expect(report.repaired).toEqual([path]);

    const fixed = readFileSync(path, "utf-8");
    expect(fixed).toMatch(/^id: req\.idws$/m);
    expect(store.get("req.idws")).toBeDefined();
  });

  it("does not auto-fix a genuinely invalid status value", () => {
    const front = VALID_FRONT.replace("id: req.demo", "id: req.banana").replace(
      "status: generated",
      "status: banana",
    );
    const path = writeSpec("requirements/req.banana.md", front);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.fixable).toBe(false);
    expect(report.repaired).toEqual([]);
    expect(report.remaining).toHaveLength(1);
    expect(readFileSync(path, "utf-8")).toContain("status: banana");
  });

  it("does not auto-fix a missing status", () => {
    const front = VALID_FRONT.replace("id: req.demo", "id: req.nostatus").replace(
      "status: generated\n",
      "",
    );
    const path = writeSpec("requirements/req.nostatus.md", front);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: true });
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.fixable).toBe(false);
    expect(report.repaired).toEqual([]);
    expect(readFileSync(path, "utf-8")).not.toMatch(/^status:/m);
  });
});

describe("v1.8 WS2 — repair --fix builds the index on a clean store", () => {
  const indexPath = () => join(specsDir, "_meta", "index.db");

  it("clean store + --fix: builds the index so the doctor advice holds", () => {
    writeSpec("requirements/req.demo.md", VALID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    // No index yet on a fresh store.
    expect(store.indexState?.state).not.toBe("loaded");
    expect(existsSync(indexPath())).toBe(false);

    const report = repairSpecStore(store, { fix: true });
    expect(report.repaired).toHaveLength(0); // clean store — nothing to repair

    // --fix built the derived index (file on disk + loaded state).
    expect(existsSync(indexPath())).toBe(true);
    expect(store.indexState?.state).toBe("loaded");
  });

  it("clean store + scan-only (no --fix): does NOT build the index", () => {
    writeSpec("requirements/req.demo.md", VALID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    const report = repairSpecStore(store, { fix: false });
    expect(report.repaired).toHaveLength(0);

    expect(existsSync(indexPath())).toBe(false);
    expect(store.indexState?.state).not.toBe("loaded");
  });

  it("repeat --fix on an unchanged clean store: fast-path no-op, index stays loaded", () => {
    writeSpec("requirements/req.demo.md", VALID_FRONT);
    store.close();
    store = SpecStore.open(storeRoot, { create: true });

    repairSpecStore(store, { fix: true }); // builds index + cache
    expect(store.indexState?.state).toBe("loaded");

    // Fresh store; unchanged tree -> fast path; index already loaded.
    store.close();
    store = SpecStore.open(storeRoot, { create: true });
    const second = repairSpecStore(store, { fix: true });
    expect(second.repaired).toEqual([]);
    expect(store.indexState?.state).toBe("loaded");
  });
});