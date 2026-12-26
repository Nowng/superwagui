import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ExtractorManifestSchema, defaultMatcherFor, runExtractor, scanWithExtractor } from "../external.js";
import { loadFacts } from "../scan.js";
import { computeDigest } from "../../verify/digest.js";

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = fileURLToPath(new URL("../extractors/annotation-cli.ts", import.meta.url));

describe("external extractor protocol", () => {
  it("runs the example annotation extractor through the protocol", () => {
    const manifest = ExtractorManifestSchema.parse({
      name: "annotation",
      languages: ["c"],
      command: "pnpm",
      args: ["exec", "tsx", CLI_PATH],
      description: "example: wagui comment annotations",
    });
    const facts = runExtractor(manifest, {
      repoRoot: FIXTURE_DIR,
      files: [join(FIXTURE_DIR, "fixtures", "todo.c")],
    });
    expect(facts.length).toBe(2);
    expect(facts.every((f) => f.kind === "annotation")).toBe(true);
    expect(facts[0].digest).toMatch(/^sha256:/);
  });

  it("fails loudly when the extractor command is broken", () => {
    expect(() =>
      runExtractor(
        { name: "broken", languages: ["c"], command: "false", args: [] },
        { repoRoot: "/tmp", files: [] },
      ),
    ).toThrow(/extractor broken failed/);
  });
});

const SCAN_REPO = join(FIXTURE_DIR, "fixtures", "scan");
const STUB_EXTRACTOR = join(FIXTURE_DIR, "fixtures", "stub-extractor.py");

describe("scanWithExtractor", () => {
  function stubManifest() {
    return ExtractorManifestSchema.parse({
      name: "stub",
      languages: ["python"],
      command: "python3",
      args: [STUB_EXTRACTOR],
    });
  }

  function freshOutPath(): string {
    return join(mkdtempSync(join(tmpdir(), "wg-scan-")), "facts.json");
  }

  it("writes a loadFacts-compatible FactsFile", () => {
    const outPath = freshOutPath();
    const result = scanWithExtractor(SCAN_REPO, stubManifest(), { outPath });
    expect(result.outPath).toBe(outPath);
    const loaded = loadFacts(outPath);
    expect(loaded.fileCount).toBe(result.fileCount);
    // Only pkg/sample.py is collected; node_modules/skip.py is excluded.
    expect(loaded.fileCount).toBe(1);
    expect(loaded.facts.length).toBeGreaterThan(0);
    expect(loaded.facts.every((f) => ["function", "class"].includes(f.kind))).toBe(true);
    expect(loaded.facts.every((f) => /^sha256:/.test(f.digest))).toBe(true);
    expect(loaded.facts.every((f) => f.file === "pkg/sample.py")).toBe(true);
  });

  it("skips excluded dirs", () => {
    const outPath = freshOutPath();
    const result = scanWithExtractor(SCAN_REPO, stubManifest(), { outPath });
    expect(result.fileCount).toBe(1);
    expect(loadFacts(outPath).facts.every((f) => !f.file.includes("node_modules"))).toBe(true);
  });
});

const PROJECT_ROOT = join(FIXTURE_DIR, "..", "..", "..", "..", "..");
const PY_EXTRACTOR = join(PROJECT_ROOT, "extractors", "python", "extract.py");
const SAMPLE_PY_REL = "packages/spec-core/src/facts/__tests__/fixtures/sample.py";

describe("extractor language → file selection", () => {
  it("derives the default matcher from manifest.languages", () => {
    const m = defaultMatcherFor({ languages: ["python"] });
    expect(m("a.py")).toBe(true);
    expect(m("b.go")).toBe(false);
    const both = defaultMatcherFor({ languages: ["python", "go"] });
    expect(both("a.py")).toBe(true);
    expect(both("b.go")).toBe(true);
    expect(both("c.txt")).toBe(false);
  });

  it("throws for languages outside the registry", () => {
    expect(() => defaultMatcherFor({ languages: ["brainfuck"] })).toThrow(/unknown extractor language/);
  });

  it("scanWithExtractor collects only declared languages' files", () => {
    const repo = mkdtempSync(join(tmpdir(), "wg-ext-lang-"));
    try {
      writeFileSync(join(repo, "a.py"), "def f():\n    pass\n");
      writeFileSync(join(repo, "b.go"), "package main\n");
      const outPath = join(repo, "out", "facts.json");
      const result = scanWithExtractor(
        repo,
        { name: "noop", languages: ["python"], command: "node", args: ["-e", "console.log('[]')"] },
        { outPath },
      );
      expect(result.fileCount).toBe(1); // only a.py, not b.go
      expect(loadFacts(outPath).fileCount).toBe(1);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("extractor arg resolution", () => {
  it("resolves relative args against repoRoot, not the process cwd", () => {
    const repo = mkdtempSync(join(tmpdir(), "wg-ext-args-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "wg-ext-cwd-"));
    try {
      writeFileSync(
        join(repo, "echo-args.cjs"),
        "require('node:fs').writeFileSync(require('node:path').join(process.env.ARGS_OUT, 'argv.json'), JSON.stringify(process.argv)); console.log('[]');\n",
      );
      process.env.ARGS_OUT = repo;
      const cwdBackup = process.cwd();
      process.chdir(elsewhere); // simulate server started elsewhere
      try {
        const facts = runExtractor(
          { name: "args", languages: ["python"], command: "node", args: ["./echo-args.cjs"] },
          { repoRoot: repo, files: [] },
        );
        expect(facts).toEqual([]);
        const argv = JSON.parse(readFileSync(join(repo, "argv.json"), "utf-8")) as string[];
        expect(argv[1]).toBe(join(repo, "echo-args.cjs")); // absolute, repoRoot-based
      } finally {
        process.chdir(cwdBackup);
        delete process.env.ARGS_OUT;
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("leaves non-path args (flags, bare words) untouched", () => {
    const repo = mkdtempSync(join(tmpdir(), "wg-ext-args2-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "wg-ext-cwd2-"));
    try {
      writeFileSync(
        join(repo, "echo-args.cjs"),
        "require('node:fs').writeFileSync(require('node:path').join(process.env.ARGS_OUT, 'argv.json'), JSON.stringify(process.argv)); console.log('[]');\n",
      );
      process.env.ARGS_OUT = repo;
      const cwdBackup = process.cwd();
      process.chdir(elsewhere);
      try {
        // "-e" is a bare flag: must not be rewritten to <repoRoot>/-e.
        runExtractor(
          { name: "args", languages: ["python"], command: "node", args: ["./echo-args.cjs", "-e"] },
          { repoRoot: repo, files: [] },
        );
        const argv = JSON.parse(readFileSync(join(repo, "argv.json"), "utf-8")) as string[];
        expect(argv[1]).toBe(join(repo, "echo-args.cjs"));
        expect(argv[2]).toBe("-e"); // untouched
      } finally {
        process.chdir(cwdBackup);
        delete process.env.ARGS_OUT;
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});

describe("python stdlib-ast extractor", () => {
  it("emits function/class facts with digests matching computeDigest", () => {
    const facts = runExtractor(
      { name: "wagui-python-ast", languages: ["python"], command: "python3", args: [PY_EXTRACTOR] },
      { repoRoot: PROJECT_ROOT, files: [SAMPLE_PY_REL] },
    );
    // Exact deterministic output: sorted by (file, startLine, name); the
    // decorator line is excluded from startLine; `import os` is not a fact.
    expect(
      facts.map((f) => ({ id: f.id, name: f.name, kind: f.kind, startLine: f.startLine, endLine: f.endLine })),
    ).toEqual([
      { id: "function:decorated:7", name: "decorated", kind: "function", startLine: 7, endLine: 8 },
      { id: "function:fetch:11", name: "fetch", kind: "function", startLine: 11, endLine: 12 },
      { id: "function:outer:15", name: "outer", kind: "function", startLine: 15, endLine: 18 },
      { id: "function:inner:16", name: "inner", kind: "function", startLine: 16, endLine: 17 },
      { id: "class:Config:21", name: "Config", kind: "class", startLine: 21, endLine: 26 },
      { id: "function:load:22", name: "load", kind: "function", startLine: 22, endLine: 23 },
      { id: "function:save:25", name: "save", kind: "function", startLine: 25, endLine: 26 },
    ]);
    expect(facts.every((f) => f.file === SAMPLE_PY_REL)).toBe(true);
    for (const f of facts) {
      expect(f.digest).toBe(computeDigest(join(PROJECT_ROOT, SAMPLE_PY_REL), f.startLine, f.endLine));
    }
  });
});