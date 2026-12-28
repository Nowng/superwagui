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