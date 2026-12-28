import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SpecStore, computeDigest, loadFacts, specToMarkdown, type SpecNode } from "@superwagui/spec-core";
import { createWaguiServer } from "../server.js";

const repoRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-src-"));
const storeRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-store-"));
writeFileSync(join(storeRoot, "target.c"), "int store_target(void) { return 1; }\nint store_other(void);\n");

const NODE: SpecNode = {
  id: "req.demo",
  type: "requirement",
  ears: "event",
  status: "generated",
  nature: "technical",
  origin: "explicit",
  confidence: 0.9,
  title: "Demo requirement",
  sources: [],
  edges: [],
  review: [],
};

const goodSource = () => ({
  path: "target.c",
  startLine: 1,
  endLine: 2,
  digest: computeDigest(join(storeRoot, "target.c"), 1, 2),
  certainty: "static" as const,
});

// Shared by the pipeline tool test suites (v1.1 WS3).
const pipeRoot = () => mkdtempSync(join(tmpdir(), "wagui-mcp-pipe-"));
const sessionFile = (root: string) => join(root, ".superwagui", "session.json");
const readSession = (root: string) =>
  JSON.parse(readFileSync(sessionFile(root), "utf8")) as { state: string; ctx: Record<string, unknown> };

let client: Client;

beforeAll(async () => {
  const server = createWaguiServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
});

afterAll(() => {
  void client.close();
});

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ type: string; text?: string }>;
  };

const callJson = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await call(name, args);
  expect(res.isError).toBeUndefined();
  return JSON.parse(res.content[0].text as string);
};

describe("wagui MCP server", () => {
  it("lists exactly the 23 swg_ tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "swg_check_drift",
        "swg_coverage",
        "swg_export_dossier",
        "swg_pipeline_advance",
        "swg_pipeline_record",
        "swg_pipeline_status",
        "swg_plan_coverage",
        "swg_repair",
        "swg_reverse_report",
        "swg_review_queue",
        "swg_review_rework",
        "swg_review_submit",
        "swg_review_supersede",
        "swg_scan",
        "swg_spec_get",
        "swg_spec_link",
        "swg_spec_note",
        "swg_spec_query",
        "swg_spec_search",
        "swg_spec_transition",
        "swg_spec_upsert",
        "swg_store_open",
        "swg_verify_citations",
      ].sort(),
    );
  });

  it("disambiguates structured query from full-text search (WS5)", async () => {
    const { tools } = await client.listTools();
    const query = tools.find((t) => t.name === "swg_spec_query");
    const search = tools.find((t) => t.name === "swg_spec_search");
    // query = structured filtering; must not claim full-text semantics
    expect(query?.description).toMatch(/structured/i);
    expect(query?.description).toMatch(/filter/i);
    expect(query?.description).not.toMatch(/full-text/i);
    // search = full-text; must not claim structured semantics
    expect(search?.description).toMatch(/full-text/i);
    expect(search?.description).not.toMatch(/structured/i);
    // each points at the other tool for the opposite job
    expect(query?.description).toMatch(/swg_spec_search/);
    expect(search?.description).toMatch(/swg_spec_query/);
  });

  it("swg_export_dossier renders a dossier from a store root", async () => {
    const exportStore = mkdtempSync(join(tmpdir(), "wagui-mcp-export-"));
    mkdirSync(join(exportStore, ".superwagui", "specs", "requirements"), { recursive: true });
    const exportNode: SpecNode = {
      ...NODE,
      id: "req.export-demo",
      sources: [{ path: "target.c", startLine: 1, endLine: 2, digest: "sha256:exportdemo", certainty: "static" }],
    };
    writeFileSync(
      join(exportStore, ".superwagui", "specs", "requirements", "req.export-demo.md"),
      specToMarkdown({ node: exportNode, body: "Export fixture body." }),
    );
    const outDir = mkdtempSync(join(tmpdir(), "wagui-mcp-export-out-"));
    const res = await callJson("swg_export_dossier", {
      root: exportStore,
      outDir,
      format: "both",
      generatedAt: "2026-12-07T00:00:00Z",
    });
    expect(res.items).toBe(1);
    expect(res.outputs.some((p: string) => p.endsWith("index.html"))).toBe(true);
    expect(res.outputs.some((p: string) => p.endsWith(join(outDir, "index.md")))).toBe(true);
    expect(existsSync(join(outDir, "index.html"))).toBe(true);
    expect(existsSync(join(outDir, "index.md"))).toBe(true);
    // v1.2 WS5 OBS-C: flat layout — no dossier/ subdirectory.
    expect(existsSync(join(outDir, "dossier"))).toBe(false);
    const bogus = await call("swg_export_dossier", {
      root: join(tmpdir(), "definitely-not-a-wagui-store"),
      outDir,
    });
    expect(bogus.isError).toBe(true);
  });

  it("swg_store_open refuses to create a skeleton without create:true", async () => {
    const fresh = mkdtempSync(join(tmpdir(), "wagui-mcp-openfresh-"));
    try {
      const res = await call("swg_store_open", { root: fresh });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toMatch(/not a store/);
      expect(res.content[0].text).toContain(".superwagui/specs");
      expect(existsSync(join(fresh, ".superwagui"))).toBe(false);

      const created = await call("swg_store_open", { root: fresh, create: true });
      expect(created.isError).toBeUndefined();
      expect(existsSync(join(fresh, ".superwagui", "specs", "requirements"))).toBe(true);
      expect(existsSync(join(fresh, "specs"))).toBe(false);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it("swg_store_open treats root as the project root (WS3)", async () => {
    const repo = pipeRoot();
    try {
      const store = SpecStore.open(repo, { create: true });
      store.upsert({ ...NODE, id: "req.ws3" }, { by: "test" });
      store.close();
      const res = await callJson("swg_store_open", { root: repo });
      expect(res.ok).toBe(true);
      expect(res.specCount).toBe(1);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("swg_store_open rejects the legacy <root>/specs layout (WS3)", async () => {
    const legacy = pipeRoot();
    try {
      mkdirSync(join(legacy, "specs", "requirements"), { recursive: true });
      const res = await call("swg_store_open", { root: legacy });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain(".superwagui/specs");
    } finally {
      rmSync(legacy, { recursive: true, force: true });
    }
  });

  it("swg_spec_upsert exposes the full SpecNode schema in tools/list (W-5)", async () => {
    const { tools } = await client.listTools();
    const upsert = tools.find((t) => t.name === "swg_spec_upsert");
    expect(upsert).toBeDefined();
    const inputSchema = (upsert as { inputSchema: Record<string, unknown> }).inputSchema;
    const node = (inputSchema.properties as Record<string, unknown>).node as {
      type?: string;
      properties?: Record<string, unknown>;
    };
    expect(node.type).toBe("object");
    for (const field of ["id", "type", "ears", "status", "nature", "origin", "confidence", "title", "sources", "edges", "review"]) {
      expect(node.properties).toHaveProperty(field);
    }
    // The EARS enum is visible up front — callers no longer have to guess (W-1/W-5).
    expect(JSON.stringify(node)).toContain("ubiquitous");
    expect(JSON.stringify(node)).toContain("unwanted");
  });

  it("swg_store_open reports resolved sourceRoot and whether it defaulted", async () => {
    const fresh = mkdtempSync(join(tmpdir(), "wagui-mcp-srcroot-"));
    const src = mkdtempSync(join(tmpdir(), "wagui-mcp-srcroot-src-"));
    try {
      await call("swg_store_open", { root: fresh, create: true });
      const defaulted = await callJson("swg_store_open", { root: fresh });
      expect(defaulted.sourceRootWasDefaulted).toBe(true);
      expect(defaulted.sourceRoot).toBe(fresh);
      expect(defaulted.sourceRootOrigin).toBe("root");

      const explicit = await callJson("swg_store_open", { root: fresh, sourceRoot: src });
      expect(explicit.sourceRootWasDefaulted).toBe(false);
      expect(explicit.sourceRoot).toBe(src);
      expect(explicit.sourceRootOrigin).toBe("explicit");

      // W-2: once an explicit open persisted the sourceRoot, a bare open remembers it.
      const remembered = await callJson("swg_store_open", { root: fresh });
      expect(remembered.sourceRoot).toBe(src);
      expect(remembered.sourceRootOrigin).toBe("persisted");
    } finally {
      rmSync(fresh, { recursive: true, force: true });
      rmSync(src, { recursive: true, force: true });
    }
  });

  it("swg_coverage on a non-store root errors instead of reporting zeros", async () => {
    const plain = mkdtempSync(join(tmpdir(), "wagui-mcp-nonstore-"));
    try {
      const res = await call("swg_coverage", { root: plain });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toMatch(/specs\//);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it("end-to-end: open, upsert, query, transition, verify, report", async () => {
    await call("swg_store_open", { root: storeRoot, create: true });
    await call("swg_spec_upsert", {
      node: { ...NODE, status: "under_review", sources: [goodSource()] },
      by: "agent",
      root: storeRoot,
    });
    expect((await callJson("swg_spec_get", { specId: "req.demo", root: storeRoot })).status).toBe("under_review");
    expect(
      (await callJson("swg_spec_query", { status: ["under_review"], root: storeRoot })).map((n: SpecNode) => n.id),
    ).toEqual(["req.demo"]);
    expect(
      (await callJson("swg_spec_search", { query: "demo", root: storeRoot })).map((n: SpecNode) => n.id),
    ).toEqual(["req.demo"]);
    await call("swg_spec_transition", { specId: "req.demo", to: "confirmed", by: "human", root: storeRoot });
    const report = await callJson("swg_reverse_report", { root: storeRoot });
    expect(report.counts.total).toBe(1);
    expect(report.passRate.rate).toBe(1);
    const verify = await callJson("swg_verify_citations", { root: storeRoot });
    expect(verify.verdicts[0].status).toBe("verified");
  });

  it("returns tool errors instead of crashing", async () => {
    const res = await call("swg_spec_get", { specId: "req.ghost", root: storeRoot });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not found|not_found/i);
  });

  it("surfaces SpecStoreError code as JSON alongside the message", async () => {
    const res = await call("swg_spec_get", { specId: "req.ghost", root: storeRoot });
    expect(res.isError).toBe(true);
    const parsed = JSON.parse(res.content[0].text as string) as { message: string; code: string };
    expect(parsed.code).toBe("not_found");
    expect(parsed.message).toContain("spec not found");
  });

  it("unknown-id verify_citations error carries a remediation hint", async () => {
    await call("swg_store_open", { root: storeRoot, create: true });
    const res = await call("swg_verify_citations", { root: storeRoot, ids: ["req.nothere"] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("check root/sourceRoot or swg_spec_search");
  });

  it("loadFacts not-found error carries a remediation hint", () => {
    expect(() => loadFacts(join(tmpdir(), "wagui-definitely-missing", "facts.json"))).toThrow(
      /run swg_scan\(root=...\) or pass factsPath/,
    );
  });

  describe("swg_coverage", () => {
    const makeFacts = () => ({
      generatedAt: "2026-12-06T00:00:00.000Z",
      fileCount: 1,
      facts: [
        { id: "fact:parse:1", kind: "function", name: "cjson_parse", file: "cov.c", startLine: 1, endLine: 3, digest: "sha256:aa" },
        { id: "fact:alloc:5", kind: "function", name: "cjson_alloc", file: "cov.c", startLine: 5, endLine: 7, digest: "sha256:bb" },
      ],
    });

    const writeFacts = (root: string) => {
      writeFileSync(join(root, "cov.c"), "int cjson_parse(void) { return 0; }\n\nint cjson_alloc(void) { return 1; }\n");
      const factsDir = join(root, "facts");
      mkdirSync(factsDir);
      const factsPath = join(factsDir, "facts.json");
      writeFileSync(factsPath, JSON.stringify(makeFacts(), null, 2));
      return factsPath;
    };

    it("reports gaps and coverage from a provided facts file", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-cov-"));
      const factsPath = writeFacts(root);
      await call("swg_store_open", { root, create: true });
      await call("swg_spec_upsert", {
        node: {
          ...NODE,
          id: "impl.cov.parse",
          status: "under_review",
          sources: [{ path: "cov.c", startLine: 1, endLine: 3, digest: "sha256:aa", certainty: "static" }],
        },
        by: "agent",
        root,
      });
      const cov = await callJson("swg_coverage", { root, factsPath });
      expect(cov.denominator).toBe(2);
      expect(cov.covered).toBe(1);
      expect(cov.gaps).toHaveLength(1);
      expect(cov.gaps[0].name).toBe("cjson_alloc");
    });

    it("works with zero specs", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-cov0-"));
      const factsPath = writeFacts(root);
      await call("swg_store_open", { root, create: true });
      const cov = await callJson("swg_coverage", { root, factsPath });
      expect(cov.denominator).toBe(2);
      expect(cov.covered).toBe(0);
      expect(cov.gaps).toHaveLength(2);
    });

    it("on a missing store fails loudly", async () => {
      const res = await call("swg_coverage", { root: "/nonexistent/nowhere-42" });
      expect(res.isError).toBe(true);
    });

    it("warns on root mismatch when citations are prefixed but facts are not", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-covpfx-"));
      const factsPath = writeFacts(root);
      mkdirSync(join(root, "prefix"), { recursive: true });
      writeFileSync(join(root, "prefix", "cov.c"), "int cjson_parse(void) { return 0; }\n\nint cjson_alloc(void) { return 1; }\n");
      // B-3: the handcrafted facts must be NEWER than the sources, or the
      // handler treats them as stale and rescans over them.
      const future = new Date(Date.now() + 5000);
      utimesSync(factsPath, future, future);
      await call("swg_store_open", { root, create: true });
      await call("swg_spec_upsert", {
        node: {
          ...NODE,
          id: "impl.cov.prefixed",
          status: "under_review",
          sources: [{ path: "prefix/cov.c", startLine: 1, endLine: 3, digest: "sha256:aa", certainty: "static" }],
        },
        by: "agent",
        root,
      });
      const cov = await callJson("swg_coverage", { root, factsPath });
      expect(cov.covered).toBe(0);
      expect(cov.warning).toMatch(/prefix|mismatch/i);
    });

    it("skips auto-scan and warns when sourceRoot is not a code repo", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-covnc-"));
      writeFileSync(join(root, "README.txt"), "docs only\n");
      await call("swg_store_open", { root, create: true });
      const res = await call("swg_coverage", { root });
      expect(res.isError).toBeUndefined();
      const cov = JSON.parse(res.content[0].text as string);
      expect(cov.warning).toMatch(/auto-scan|code repo/i);
      expect(existsSync(join(root, "facts", "facts.json"))).toBe(false);
    });
  });

  describe("swg_check_drift", () => {
    const SRC = "int add(int a, int b) { return a + b; }\n";

    const setupDriftRepo = () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-drift-"));
      writeFileSync(join(root, "a.c"), SRC);
      const digest = computeDigest(join(root, "a.c"), 1, 1);
      const factsPath = join(root, "facts.json");
      writeFileSync(
        factsPath,
        JSON.stringify({
          generatedAt: "2026-12-06T00:00:00.000Z",
          fileCount: 1,
          facts: [
            { id: "fact:add:1", kind: "function", name: "add", file: "a.c", startLine: 1, endLine: 1, digest },
          ],
        }),
      );
      return { root, factsPath, digest };
    };

    const driftNode = (digest: string) => ({
      ...NODE,
      id: "impl.add",
      status: "under_review",
      sources: [{ path: "a.c", startLine: 1, endLine: 1, digest, certainty: "static" as const }],
    });

    it("reports clean when digests match", async () => {
      const { root, factsPath, digest } = setupDriftRepo();
      await call("swg_store_open", { root, create: true });
      await call("swg_spec_upsert", { node: driftNode(digest), by: "agent", root });
      const res = await callJson("swg_check_drift", { root, factsPath });
      expect(res).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
    });

    it("flags changed source when the cited range no longer matches", async () => {
      const { root, factsPath, digest } = setupDriftRepo();
      await call("swg_store_open", { root, create: true });
      await call("swg_spec_upsert", { node: driftNode(digest), by: "agent", root });
      // Mutate the source inside the cited range, then recompute facts (plan Task 5 step 3.2).
      const mutated = "int add(int a, int b) { return a - b; }\n";
      writeFileSync(join(root, "a.c"), mutated);
      const newDigest = computeDigest(join(root, "a.c"), 1, 1);
      writeFileSync(
        factsPath,
        JSON.stringify({
          generatedAt: "2026-12-06T00:00:00.000Z",
          fileCount: 1,
          facts: [
            { id: "fact:add:1", kind: "function", name: "add", file: "a.c", startLine: 1, endLine: 1, digest: newDigest },
          ],
        }),
      );
      const res = await callJson("swg_check_drift", { root, factsPath });
      expect(res.drift).toHaveLength(1);
      expect(res.drift[0]).toMatchObject({ specId: "impl.add", kind: "changed" });
    });

    it("rejects empty-digest sources at upsert so they never reach the store", async () => {
      // Ruling: SourceSchema requires digest min(1) and markdownToSpec revalidates on
      // load, so an empty-digest node can never exist in a store; the unverifiable
      // path is covered by core unit tests (Task 2). The MCP layer must fail loudly.
      const { root } = setupDriftRepo();
      await call("swg_store_open", { root, create: true });
      const up = await call("swg_spec_upsert", { node: driftNode(""), by: "agent" });
      expect(up.isError).toBe(true);
      expect(up.content[0].text).toMatch(/digest/);
      const res = await callJson("swg_check_drift", { root, factsPath: join(root, "facts.json") });
      expect(res).toEqual({ clean: 0, unverifiableIds: [], drift: [] });
    });

    it("on a missing store fails loudly", async () => {
      const res = await call("swg_check_drift", { root: "/nonexistent/nowhere-43" });
      expect(res.isError).toBe(true);
    });

    it("verifies citations by digest fallback when facts use bare paths (B-1)", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-driftpfx-"));
      mkdirSync(join(root, "prefix"), { recursive: true });
      writeFileSync(join(root, "prefix", "a.c"), SRC);
      const digest = computeDigest(join(root, "prefix", "a.c"), 1, 1);
      const factsPath = join(root, "facts.json");
      // Facts recorded with bare paths; specs cite prefixed paths.
      writeFileSync(
        factsPath,
        JSON.stringify({
          generatedAt: "2026-12-06T00:00:00.000Z",
          fileCount: 1,
          facts: [
            { id: "fact:add:1", kind: "function", name: "add", file: "a.c", startLine: 1, endLine: 1, digest },
          ],
        }),
      );
      await call("swg_store_open", { root, create: true });
      await call("swg_spec_upsert", {
        node: { ...NODE, id: "impl.add.pfx", status: "under_review", sources: [{ path: "prefix/a.c", startLine: 1, endLine: 1, digest, certainty: "static" as const }] },
        by: "agent",
        root,
      });
      const res = await callJson("swg_check_drift", { root, factsPath });
      // B-1: the cited file exists and its digest matches, so the citation
      // verifies even though no fact covers the range (constants/config are
      // not fact-indexed).
      expect(res).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
    });

    it("warns on prefix mismatch when every cited file is truly missing", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-driftmiss-"));
      mkdirSync(join(root, "prefix"), { recursive: true });
      const gone = join(root, "prefix", "gone.c");
      writeFileSync(gone, SRC);
      const digest = computeDigest(gone, 1, 1);
      const factsPath = join(root, "facts.json");
      // Facts recorded with bare paths; specs cite prefixed paths.
      writeFileSync(
        factsPath,
        JSON.stringify({
          generatedAt: "2026-12-06T00:00:00.000Z",
          fileCount: 1,
          facts: [
            { id: "fact:add:1", kind: "function", name: "add", file: "a.c", startLine: 1, endLine: 1, digest: "sha256:0000" },
          ],
        }),
      );
      await call("swg_store_open", { root, create: true });
      await call("swg_spec_upsert", {
        node: { ...NODE, id: "impl.add.gone", status: "under_review", sources: [{ path: "prefix/gone.c", startLine: 1, endLine: 1, digest, certainty: "static" as const }] },
        by: "agent",
        root,
      });
      rmSync(gone); // the cited file disappears after seeding
      const res = await callJson("swg_check_drift", { root, factsPath });
      expect(res.drift.every((d: { kind: string }) => d.kind === "missing")).toBe(true);
      expect(res.warning).toMatch(/prefix|mismatch/i);
    });

    it("skips auto-scan and warns when sourceRoot is not a code repo", async () => {
      const root = mkdtempSync(join(tmpdir(), "wagui-driftnc-"));
      writeFileSync(join(root, "README.txt"), "docs only\n");
      await call("swg_store_open", { root, create: true });
      const res = await call("swg_check_drift", { root });
      expect(res.isError).toBeUndefined();
      const out = JSON.parse(res.content[0].text as string);
      expect(out.warning).toMatch(/auto-scan|code repo/i);
      expect(existsSync(join(root, "facts", "facts.json"))).toBe(false);
    });
  });
});

describe("swg_verify_citations sampling", () => {
  const sampRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-samp-"));
  writeFileSync(
    join(sampRoot, "s.c"),
    "int s0(void);\nint s1(void);\nint s2(void);\nint s3(void);\nint s4(void);\n",
  );
  const sampNode = (id: string, line: number): SpecNode => ({
    ...NODE,
    id,
    status: "under_review",
    sources: [
      {
        path: "s.c",
        startLine: line,
        endLine: line,
        digest: computeDigest(join(sampRoot, "s.c"), line, line),
        certainty: "static",
      },
    ],
  });

  beforeAll(async () => {
    await call("swg_store_open", { root: sampRoot, create: true });
    for (let i = 0; i < 5; i++) {
      await call("swg_spec_upsert", { node: sampNode(`samp.n${i}`, i + 1), by: "agent", root: sampRoot });
    }
  });

  it("samples deterministically within a session", async () => {
    const storeIds = ["samp.n0", "samp.n1", "samp.n2", "samp.n3", "samp.n4"];
    const r1 = await callJson("swg_verify_citations", { root: sampRoot, sample: 3 });
    expect(r1.ids).toHaveLength(3);
    for (const id of r1.ids) expect(storeIds).toContain(id);
    expect(r1.verdicts.map((v: { specId: string }) => v.specId).sort()).toEqual([...r1.ids].sort());
    const r2 = await callJson("swg_verify_citations", { root: sampRoot, sample: 3 });
    expect(r2.ids).toEqual(r1.ids);
  });

  it("accepts explicit ids", async () => {
    const r = await callJson("swg_verify_citations", { root: sampRoot, ids: ["samp.n2"] });
    expect(r.verdicts).toHaveLength(1);
    expect(r.verdicts[0].specId).toBe("samp.n2");
  });

  it("fails loudly on unknown id", async () => {
    const res = await call("swg_verify_citations", { root: sampRoot, ids: ["ghost"] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/ghost/);
  });
});

describe("swg_scan with external extractor", () => {
  // Resolve from this file's location (not cwd) so the test passes under both
  // `pnpm --filter @superwagui/spec-mcp test` and the root vitest run.
  const here = dirname(fileURLToPath(import.meta.url));
  const EXTRACT_PY = join(here, "..", "..", "..", "..", "extractors", "python", "extract.py");
  const pyRepo = mkdtempSync(join(tmpdir(), "wagui-mcp-py-"));
  writeFileSync(
    join(pyRepo, "sample.py"),
    "def hello():\n    return 1\n\nclass Thing:\n    pass\n",
  );

  it("runs an external extractor and writes a FactsFile", async () => {
    const outPath = join(pyRepo, "out", "facts.json");
    const res = await callJson("swg_scan", {
      sourceRoot: pyRepo,
      outPath,
      extractor: { name: "py", languages: ["python"], command: "python3", args: [EXTRACT_PY] },
    });
    expect(res.fileCount).toBe(1);
    expect(res.factCount).toBe(2);
    const facts = loadFacts(outPath).facts;
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.every((f) => f.kind === "function" || f.kind === "class")).toBe(true);
    expect(facts.map((f) => f.name).sort()).toEqual(["Thing", "hello"]);
  });

  it("without extractor keeps the tree-sitter path", async () => {
    const root = mkdtempSync(join(tmpdir(), "wagui-mcp-tree-"));
    writeFileSync(join(root, "a.c"), "int greet(void) { return 0; }\n");
    const outPath = join(root, "out", "facts.json");
    const res = await callJson("swg_scan", { sourceRoot: root, outPath });
    expect(res.fileCount).toBe(1);
    expect(res.skipped).toBeDefined();
    const facts = loadFacts(outPath).facts;
    expect(facts.some((f) => f.kind === "function" && f.name === "greet")).toBe(true);
  });
});

describe("swg_review_queue and swg_review_submit", () => {
  const reviewRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-review-"));
  writeFileSync(join(reviewRoot, "sample.c"), "int sample_func(void) { return 1; }\n");
  const reviewSource = () => ({
    path: "sample.c",
    startLine: 1,
    endLine: 1,
    digest: computeDigest(join(reviewRoot, "sample.c"), 1, 1),
    certainty: "static" as const,
  });

  beforeAll(async () => {
    await call("swg_store_open", { root: reviewRoot, create: true });
    
    // Create test specs with different statuses
    await call("swg_spec_upsert", {
      node: {
        id: "review.test1",
        type: "requirement",
        ears: "event",
        status: "under_review",
        nature: "technical",
        origin: "explicit",
        confidence: 0.8,
        title: "Test requirement 1",
        sources: [reviewSource()],
        edges: [],
        review: [],
      },
      by: "test-agent",
      root: reviewRoot,
    });
    
    await call("swg_spec_upsert", {
      node: {
        id: "review.test2",
        type: "requirement",
        ears: "event",
        status: "under_review",
        nature: "technical",
        origin: "explicit",
        confidence: 0.9,
        title: "Test requirement 2",
        sources: [reviewSource()],
        edges: [],
        review: [],
      },
      by: "test-agent",
      root: reviewRoot,
    });
    
    await call("swg_spec_upsert", {
      node: {
        id: "review.test3",
        type: "requirement",
        ears: "event",
        status: "confirmed",
        nature: "technical",
        origin: "explicit",
        confidence: 0.95,
        title: "Test requirement 3",
        sources: [reviewSource()],
        edges: [],
        review: [],
      },
      by: "test-agent",
      root: reviewRoot,
    });
  });

  it("swg_review_queue lists under_review specs by default", async () => {
    const res = await callJson("swg_review_queue", { root: reviewRoot });
    expect(res.count).toBe(2);
    expect(res.specs).toHaveLength(2);
    expect(res.specs.every((s: { status: string }) => s.status === "under_review")).toBe(true);
  });

  it("swg_review_queue filters by status", async () => {
    const res = await callJson("swg_review_queue", { root: reviewRoot, status: ["confirmed"] });
    expect(res.count).toBe(1);
    expect(res.specs[0].id).toBe("review.test3");
  });

  it("swg_review_queue respects limit", async () => {
    const res = await callJson("swg_review_queue", { root: reviewRoot, limit: 1 });
    expect(res.count).toBe(1);
  });

  it("swg_review_submit confirms a spec", async () => {
    const res = await callJson("swg_review_submit", {
      root: reviewRoot,
      specId: "review.test1",
      decision: "confirm",
      reviewer: "test-agent",
      note: "Looks good",
    });
    expect(res.ok).toBe(true);
    expect(res.newStatus).toBe("confirmed");

    // Verify status changed and the decision was recorded in the audit log
    const node = await callJson("swg_spec_get", { specId: "review.test1", root: reviewRoot });
    expect(node.status).toBe("confirmed");
    expect(node.review).toHaveLength(2);
    expect(node.review[1].action).toBe("transition");
    expect(node.review[1].by).toBe("test-agent");
    expect(node.review[1].note).toBe("Looks good");
  });

  it("swg_review_submit rejects a spec into the rework pool", async () => {
    const res = await callJson("swg_review_submit", {
      root: reviewRoot,
      specId: "review.test2",
      decision: "reject",
      reviewer: "test-agent",
      note: "Citation points at the wrong function",
    });
    expect(res.ok).toBe(true);
    expect(res.newStatus).toBe("unknown");

    // Verify status changed and the decision was recorded in the audit log
    const node = await callJson("swg_spec_get", { specId: "review.test2", root: reviewRoot });
    expect(node.status).toBe("unknown");
    expect(node.review).toHaveLength(2);
    expect(node.review[1].action).toBe("transition");
    expect(node.review[1].by).toBe("test-agent");
  });

  it("swg_review_submit requires a note when rejecting", async () => {
    const res = await call("swg_review_submit", {
      root: reviewRoot,
      specId: "review.test2",
      decision: "reject",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("requires a note");
  });

  it("swg_review_submit fails on unknown spec", async () => {
    const res = await call("swg_review_submit", {
      root: reviewRoot,
      specId: "nonexistent",
      decision: "confirm",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not found/);
  });
});

describe("swg_spec_link validates edge type (C1 regression)", () => {
  const linkRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-link-"));

  it("rejects an edge type outside the enum without persisting it", async () => {
    await call("swg_store_open", { root: linkRoot, create: true });
    await call("swg_spec_upsert", {
      node: { ...NODE, id: "req.link-a", sources: [] },
      by: "test-agent",
      root: linkRoot,
    });
    await call("swg_spec_upsert", {
      node: { ...NODE, id: "req.link-b", sources: [] },
      by: "test-agent",
      root: linkRoot,
    });

    const bad = await call("swg_spec_link", {
      specId: "req.link-a",
      edge: { type: "implements", to: "req.link-b" },
      root: linkRoot,
    });
    expect(bad.isError).toBe(true);
    // The SDK rejects the enum violation before the handler runs; the
    // handler's own guard is defense in depth for bypassed calls.
    expect(bad.content[0].text).toMatch(/enum|invalid edge type/);

    // The invalid edge must not have been persisted.
    const a = await callJson("swg_spec_get", { specId: "req.link-a", root: linkRoot });
    expect(a.edges).toHaveLength(0);

    // A valid edge type still works, and the store stays readable.
    const ok = await callJson("swg_spec_link", {
      specId: "req.link-a",
      edge: { type: "satisfies", to: "req.link-b" },
      root: linkRoot,
    });
    expect(ok.ok).toBe(true);
    const a2 = await callJson("swg_spec_get", { specId: "req.link-a", root: linkRoot });
    expect(a2.edges).toEqual([{ type: "satisfies", to: "req.link-b" }]);
  });
});

describe("swg_check_drift stale-facts rescan (B-3)", () => {
  const setupStore = async (root: string) => {
    writeFileSync(join(root, "widget.c"), "int widget(void) { return 1; }\n");
    await call("swg_store_open", { root, create: true });
    await call("swg_spec_upsert", {
      node: {
        ...NODE,
        id: "req.widget",
        status: "under_review",
        sources: [{ path: "widget.c", startLine: 1, endLine: 1, digest: computeDigest(join(root, "widget.c"), 1, 1), certainty: "static" }],
      },
      by: "agent",
      root,
    });
  };

  const makeFactsFile = (root: string) => ({
    generatedAt: new Date().toISOString(),
    fileCount: 1,
    facts: [{ id: "fact:widget:1", kind: "function", name: "widget", file: "widget.c", startLine: 1, endLine: 1, digest: computeDigest(join(root, "widget.c"), 1, 1) }],
  });

  it("serves fresh facts as-is and reports clean", async () => {
    const root = mkdtempSync(join(tmpdir(), "wagui-drift-fresh-"));
    await setupStore(root);
    mkdirSync(join(root, ".superwagui"), { recursive: true });
    // Facts captured from the CURRENT widget.c; sources are not newer than
    // the facts file → no rescan, digest-match → clean.
    writeFileSync(join(root, ".superwagui", "facts.json"), JSON.stringify(makeFactsFile(root)));
    const res = await callJson("swg_check_drift", { root });
    expect(res.drift).toHaveLength(0);
    expect(res.clean).toBe(1);
  });

  it("rescans stale facts and reports the in-place edit as changed", async () => {
    const root = mkdtempSync(join(tmpdir(), "wagui-drift-stale-"));
    await setupStore(root);
    mkdirSync(join(root, ".superwagui"), { recursive: true });
    // Facts captured from the ORIGINAL widget.c content.
    writeFileSync(join(root, ".superwagui", "facts.json"), JSON.stringify(makeFactsFile(root)));
    // In-place edit: same line count, different content. Without the B-3
    // rescan the stale facts would still digest-match and drift would
    // wrongly report clean.
    writeFileSync(join(root, "widget.c"), "int widget(void) { return 2; }\n");
    const future = new Date(Date.now() + 5000);
    utimesSync(join(root, "widget.c"), future, future);
    const res = await callJson("swg_check_drift", { root });
    expect(res.drift).toHaveLength(1);
    expect(res.drift[0].kind).toBe("changed");
  });

  it("surfaces a migration hint when only the legacy facts file exists (v1.1 WS0)", async () => {
    const root = mkdtempSync(join(tmpdir(), "wagui-legacy-hint-"));
    try {
      await setupStore(root);
      mkdirSync(join(root, "facts"));
      writeFileSync(join(root, "facts", "facts.json"), JSON.stringify(makeFactsFile(root)));
      const res = await callJson("swg_check_drift", { root });
      expect(res.migrationHint).toContain("swg_scan");
      expect(res.migrationHint).toContain("legacy facts/facts.json found");
      // the legacy file is recommended-for-migration, never read or moved
      expect(existsSync(join(root, "facts", "facts.json"))).toBe(true);
      expect(JSON.parse(readFileSync(join(root, "facts", "facts.json"), "utf8")).fileCount).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves default facts from the source root, not the store dir (W-9)", async () => {
    const storeDir = mkdtempSync(join(tmpdir(), "wagui-w9-store-"));
    const codeDir = mkdtempSync(join(tmpdir(), "wagui-w9-code-"));
    try {
      writeFileSync(join(codeDir, "widget.c"), "int widget(void) { return 1; }\n");
      await call("swg_store_open", { root: storeDir, create: true, sourceRoot: codeDir });
      await call("swg_spec_upsert", {
        node: {
          ...NODE,
          id: "req.widget",
          status: "under_review",
          sources: [{ path: "widget.c", startLine: 1, endLine: 1, digest: computeDigest(join(codeDir, "widget.c"), 1, 1), certainty: "static" }],
        },
        by: "agent",
        root: storeDir,
      });
      // Facts at the SOURCE ROOT default location (W-8 default).
      mkdirSync(join(codeDir, ".superwagui"), { recursive: true });
      writeFileSync(join(codeDir, ".superwagui", "facts.json"), JSON.stringify(makeFactsFile(codeDir)));
      const res = await callJson("swg_check_drift", { root: storeDir });
      expect(res).toEqual({ clean: 1, unverifiableIds: [], drift: [] });
      // The store dir was never used for facts (the old behaviour looked in
      // <store>/facts/facts.json and would have missed the source-root facts).
      expect(existsSync(join(storeDir, "facts"))).toBe(false);
    } finally {
      rmSync(storeDir, { recursive: true, force: true });
      rmSync(codeDir, { recursive: true, force: true });
    }
  });
});

describe("swg_review_rework (v1.1 WS2)", () => {
  const reworkRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-rework-"));
  writeFileSync(join(reworkRoot, "rework.c"), "int rework_func(void) { return 1; }\n");
  const reworkSource = () => ({
    path: "rework.c",
    startLine: 1,
    endLine: 1,
    digest: computeDigest(join(reworkRoot, "rework.c"), 1, 1),
    certainty: "static" as const,
  });

  const fixture = (id: string, status: SpecNode["status"]): SpecNode => ({
    id,
    type: "requirement",
    ears: "event",
    status,
    nature: "technical",
    origin: "explicit",
    confidence: 0.9,
    title: `rework fixture ${id}`,
    sources: [reworkSource()],
    edges: [],
    review: [],
  });

  beforeAll(async () => {
    await call("swg_store_open", { root: reworkRoot, create: true });
    for (const [id, status] of [
      ["rework.confirmed", "confirmed"],
      ["rework.unknown", "unknown"],
      ["rework.note", "unknown"],
      ["rework.superseded", "superseded"],
      ["rework.deleted", "deleted"],
    ] as const) {
      await call("swg_spec_upsert", { node: fixture(id, status), by: "test-agent", root: reworkRoot });
    }
  });

  it("reworks a confirmed spec back to under_review with an audit event", async () => {
    const res = await callJson("swg_review_rework", {
      root: reworkRoot,
      specId: "rework.confirmed",
      reviewer: "alice",
    });
    expect(res.ok).toBe(true);
    expect(res.newStatus).toBe("under_review");
    const node = (await callJson("swg_spec_get", { specId: "rework.confirmed", root: reworkRoot })) as SpecNode;
    expect(node.status).toBe("under_review");
    const evt = node.review[node.review.length - 1];
    expect(evt.action).toBe("transition");
    expect(evt.by).toBe("alice");
  });

  it("reworks an unknown-pool spec back to under_review", async () => {
    const res = await callJson("swg_review_rework", {
      root: reworkRoot,
      specId: "rework.unknown",
      reviewer: "bob",
    });
    expect(res.ok).toBe(true);
    expect(res.newStatus).toBe("under_review");
    const node = (await callJson("swg_spec_get", { specId: "rework.unknown", root: reworkRoot })) as SpecNode;
    expect(node.status).toBe("under_review");
  });

  it("records the note on the rework audit event", async () => {
    const res = await callJson("swg_review_rework", {
      root: reworkRoot,
      specId: "rework.note",
      reviewer: "bob",
      note: "bulk reject mistake",
    });
    expect(res.ok).toBe(true);
    const node = (await callJson("swg_spec_get", { specId: "rework.note", root: reworkRoot })) as SpecNode;
    const evt = node.review[node.review.length - 1];
    expect(evt.note).toBe("bulk reject mistake");
  });

  it("refuses rework on a superseded spec (terminal state)", async () => {
    const res = await call("swg_review_rework", {
      root: reworkRoot,
      specId: "rework.superseded",
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("rejected");
  });

  it("refuses rework on a deleted spec (terminal state)", async () => {
    const res = await call("swg_review_rework", {
      root: reworkRoot,
      specId: "rework.deleted",
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("rejected");
  });

  it("fails on unknown spec id", async () => {
    const res = await call("swg_review_rework", {
      root: reworkRoot,
      specId: "rework.nope",
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("not found");
  });
});

describe("swg_review_supersede (v1.1 WS2)", () => {
  const supRoot = mkdtempSync(join(tmpdir(), "wagui-mcp-supersede-"));
  writeFileSync(join(supRoot, "sup.c"), "int sup_func(void) { return 1; }\n");
  const supSource = () => ({
    path: "sup.c",
    startLine: 1,
    endLine: 1,
    digest: computeDigest(join(supRoot, "sup.c"), 1, 1),
    certainty: "static" as const,
  });

  const fixture = (id: string, status: SpecNode["status"]): SpecNode => ({
    id,
    type: "requirement",
    ears: "event",
    status,
    nature: "technical",
    origin: "explicit",
    confidence: 0.9,
    title: `supersede fixture ${id}`,
    sources: [supSource()],
    edges: [],
    review: [],
  });

  function writeReplacement(id: string, status = "generated"): string {
    const file = join(supRoot, `replacement-${id}.md`);
    writeFileSync(
      file,
      [
        "---",
        `id: ${id}`,
        "type: requirement",
        "ears: event",
        `status: ${status}`,
        "nature: business",
        "origin: explicit",
        "confidence: 0.9",
        "title: The calculator shall sum two numbers",
        "sources: []",
        "edges: []",
        "review: []",
        "---",
        "",
        "WHEN sum is called WITH two numbers THE SYSTEM SHALL return their total.",
        "",
      ].join("\n"),
    );
    return file;
  }

  beforeAll(async () => {
    await call("swg_store_open", { root: supRoot, create: true });
    for (const [id, status] of [
      ["sup.confirmed", "confirmed"],
      ["sup.note", "confirmed"],
      ["sup.force", "confirmed"],
      ["sup.target", "confirmed"],
      ["sup.self", "confirmed"],
      ["sup.review", "under_review"],
      ["sup.old", "superseded"],
    ] as const) {
      await call("swg_spec_upsert", { node: fixture(id, status), by: "test-agent", root: supRoot });
    }
  });

  it("supersedes a confirmed spec: new spec under_review, edge linked, old retired", async () => {
    const res = await callJson("swg_review_supersede", {
      root: supRoot,
      specId: "sup.confirmed",
      fromPath: writeReplacement("sup.new"),
      reviewer: "alice",
    });
    expect(res.ok).toBe(true);
    expect(res.supersededId).toBe("sup.confirmed");
    expect(res.newId).toBe("sup.new");
    expect(res.newStatus).toBe("under_review");

    const old = (await callJson("swg_spec_get", { specId: "sup.confirmed", root: supRoot })) as SpecNode;
    expect(old.status).toBe("superseded");
    expect(old.edges).toContainEqual({ type: "supersedes", to: "sup.new" });
    const evt = old.review[old.review.length - 1];
    expect(evt.action).toBe("transition");
    expect(evt.by).toBe("alice");
    expect(evt.note).toBe("superseded by sup.new");

    const neo = (await callJson("swg_spec_get", { specId: "sup.new", root: supRoot })) as SpecNode;
    expect(neo.status).toBe("under_review");
    expect(neo.review.some((e) => e.action === "create" && e.by === "alice")).toBe(true);
  });

  it("records an explicit note on the supersede event", async () => {
    const res = await callJson("swg_review_supersede", {
      root: supRoot,
      specId: "sup.note",
      fromPath: writeReplacement("sup.note-new"),
      reviewer: "bob",
      note: "replaced by v2 wording",
    });
    expect(res.ok).toBe(true);
    const node = (await callJson("swg_spec_get", { specId: "sup.note", root: supRoot })) as SpecNode;
    expect(node.review[node.review.length - 1].note).toBe("replaced by v2 wording");
  });

  it("forces the new spec to under_review even when the file says confirmed", async () => {
    const res = await callJson("swg_review_supersede", {
      root: supRoot,
      specId: "sup.force",
      fromPath: writeReplacement("sup.forced", "confirmed"),
      reviewer: "alice",
    });
    expect(res.ok).toBe(true);
    const neo = (await callJson("swg_spec_get", { specId: "sup.forced", root: supRoot })) as SpecNode;
    expect(neo.status).toBe("under_review");
  });

  it("refuses supersede of a spec that is not confirmed", async () => {
    const res = await call("swg_review_supersede", {
      root: supRoot,
      specId: "sup.review",
      fromPath: writeReplacement("sup.review-new"),
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("rejected");
  });

  it("refuses supersede of an already-superseded spec (terminal)", async () => {
    const res = await call("swg_review_supersede", {
      root: supRoot,
      specId: "sup.old",
      fromPath: writeReplacement("sup.old-new"),
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("rejected");
  });

  it("fails on unknown spec id", async () => {
    const res = await call("swg_review_supersede", {
      root: supRoot,
      specId: "sup.nope",
      fromPath: writeReplacement("sup.nope-new"),
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("spec not found");
  });

  it("refuses to supersede a spec with itself", async () => {
    const res = await call("swg_review_supersede", {
      root: supRoot,
      specId: "sup.self",
      fromPath: writeReplacement("sup.self"),
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("cannot supersede itself");
  });

  it("fails when the target spec id already exists", async () => {
    const res = await call("swg_review_supersede", {
      root: supRoot,
      specId: "sup.target",
      fromPath: writeReplacement("sup.old"), // exists in the store
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("already exists");
  });

  it("fails when the from file does not exist", async () => {
    const res = await call("swg_review_supersede", {
      root: supRoot,
      specId: "sup.target", // untouched by earlier tests (its target check failed first)
      fromPath: join(supRoot, "nope.md"),
      reviewer: "bob",
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("cannot read");
  });
});

describe("pipeline lifecycle tools (v1.1 WS3)", () => {
  it("reports a fresh IDLE pipeline without writing a session", async () => {
    const root = pipeRoot();
    const status = await callJson("swg_pipeline_status", { root });
    expect(status).toEqual({ state: "IDLE", legalNext: ["CLARIFYING"], blocked: [] });
    expect(existsSync(sessionFile(root))).toBe(false);
  });

  it("surfaces a corrupt session file as an error", async () => {
    const root = pipeRoot();
    mkdirSync(join(root, ".superwagui"), { recursive: true });
    writeFileSync(sessionFile(root), "{not json");
    const res = await call("swg_pipeline_status", { root });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("session file corrupt");
  });

  it("advances IDLE → CLARIFYING and persists the session", async () => {
    const root = pipeRoot();
    const res = await callJson("swg_pipeline_advance", { to: "CLARIFYING", root });
    expect(res).toEqual({ ok: true, from: "IDLE", to: "CLARIFYING", legalNext: ["DESIGN_REVIEW"] });
    expect(readSession(root).state).toBe("CLARIFYING");
  });

  it("rejects an unknown target state", async () => {
    const res = await call("swg_pipeline_advance", { to: "NOWHERE", root: pipeRoot() });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("unknown state");
  });

  it("reports illegal transitions with the current state and legal next", async () => {
    const res = await call("swg_pipeline_advance", { to: "DESIGN_REVIEW", root: pipeRoot() });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("illegal transition");
    expect(res.content[0].text).toContain("current state: IDLE");
  });

  it("reports the blocking gates when a gate-blocked advance fails", async () => {
    const root = pipeRoot();
    await call("swg_pipeline_advance", { to: "CLARIFYING", root });
    await call("swg_pipeline_advance", { to: "DESIGN_REVIEW", root });
    const res = await call("swg_pipeline_advance", { to: "SPEC_BINDING", root });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("gate blocked");
    expect(res.content[0].text).toContain("has_approved_design");
  });

  it("records a design approval and unblocks the gated advance", async () => {
    const root = pipeRoot();
    await call("swg_pipeline_advance", { to: "CLARIFYING", root });
    await call("swg_pipeline_advance", { to: "DESIGN_REVIEW", root });
    const blocked = await call("swg_pipeline_advance", { to: "SPEC_BINDING", root });
    expect(blocked.isError).toBe(true);
    const ok = await callJson("swg_pipeline_record", { what: "design", by: "alice", root });
    expect(ok.recorded).toBe("design");
    expect(readSession(root).ctx.designApproved).toBe(true);
    const advanced = await callJson("swg_pipeline_advance", { to: "SPEC_BINDING", root });
    expect(advanced.to).toBe("SPEC_BINDING");
  });

  it("requires --by for design and review records", async () => {
    const root = pipeRoot();
    const design = await call("swg_pipeline_record", { what: "design", root });
    expect(design.isError).toBe(true);
    expect(design.content[0].text).toContain("record design requires");
    const review = await call("swg_pipeline_record", { what: "review", by: "  ", root });
    expect(review.isError).toBe(true);
    expect(review.content[0].text).toContain("record review requires");
  });

  it("records review done", async () => {
    const root = pipeRoot();
    const res = await callJson("swg_pipeline_record", { what: "review", by: "bob", root });
    expect(res.recorded).toBe("review");
    expect(readSession(root).ctx.reviewDone).toBe(true);
  });

  it("binds specs, validating ids against the store when one is given", async () => {
    const root = pipeRoot();
    const storeRoot = pipeRoot();
    const store = SpecStore.open(storeRoot, { create: true });
    store.upsert({ ...NODE, id: "req.pipe-demo" }, { by: "test" });
    store.close();
    const bound = await callJson("swg_pipeline_record", {
      what: "specs",
      ids: ["req.pipe-demo"],
      store: storeRoot,
      root,
    });
    expect(bound.bound).toBe(1);
    expect(readSession(root).ctx.specIds).toEqual(["req.pipe-demo"]);
    const missing = await call("swg_pipeline_record", {
      what: "specs",
      ids: ["req.pipe-ghost"],
      store: storeRoot,
      root,
    });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain("unknown spec id(s)");
  });

  it("warns loudly when specs are bound without a store", async () => {
    const root = pipeRoot();
    const res = await callJson("swg_pipeline_record", { what: "specs", ids: ["req.x"], root });
    expect(res.bound).toBe(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("NOT validated");
  });

  it("records a plan validated against the store's spec ids", async () => {
    const root = pipeRoot();
    const storeRoot = pipeRoot();
    const store = SpecStore.open(storeRoot, { create: true });
    store.upsert({ ...NODE, id: "req.pipe-demo" }, { by: "test" });
    store.close();
    const planFile = join(root, "plan.json");
    writeFileSync(
      planFile,
      JSON.stringify([
        { task_id: "t1", title: "T1", files: [], spec_ids: ["req.pipe-demo"], verification: "pnpm test" },
      ]),
    );
    const ok = await callJson("swg_pipeline_record", {
      what: "plan",
      file: planFile,
      store: storeRoot,
      root,
    });
    expect(ok.tasks).toBe(1);
    expect(readSession(root).ctx.tasks).toHaveLength(1);

    const ghost = join(root, "ghost.json");
    writeFileSync(
      ghost,
      JSON.stringify([
        { task_id: "t1", title: "T1", files: [], spec_ids: ["req.ghost"], verification: "pnpm test" },
      ]),
    );
    const bad = await call("swg_pipeline_record", {
      what: "plan",
      file: ghost,
      store: storeRoot,
      root,
    });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain("references unknown spec req.ghost");
  });

  it("rejects malformed plan records loudly", async () => {
    const root = pipeRoot();
    const noFile = await call("swg_pipeline_record", { what: "plan", root });
    expect(noFile.isError).toBe(true);
    expect(noFile.content[0].text).toContain("record plan requires");
    const missingFile = await call("swg_pipeline_record", {
      what: "plan",
      file: join(root, "nope.json"),
      root,
    });
    expect(missingFile.isError).toBe(true);
    expect(missingFile.content[0].text).toContain("file not found");
    const notArray = join(root, "not-array.json");
    writeFileSync(notArray, JSON.stringify({ tasks: [] }));
    const res = await call("swg_pipeline_record", { what: "plan", file: notArray, root });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("JSON array");
    const empty = join(root, "empty.json");
    writeFileSync(empty, JSON.stringify([]));
    const noTasks = await call("swg_pipeline_record", { what: "plan", file: empty, root });
    expect(noTasks.isError).toBe(true);
    expect(noTasks.content[0].text).toContain("no tasks");
  });

  it("exposes no pipeline override tool", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).filter((n) => n.includes("override"))).toEqual([]);
  });
});

describe("per-call root resolution (v1.1 WS3/T10)", () => {
  it("pipeline tools work on a fresh server with no prior swg_store_open", async () => {
    // A brand-new server instance whose FIRST tool call is a pipeline tool —
    // no store_open may be required (v1-1.ws3.per-call-resolution).
    const server = createWaguiServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const fresh = new Client({ name: "test-fresh", version: "0.0.0" });
    await fresh.connect(clientTransport);
    try {
      const res = (await fresh.callTool({
        name: "swg_pipeline_status",
        arguments: { root: pipeRoot() },
      })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
      expect(res.isError).toBeUndefined();
      expect(JSON.parse(res.content[0].text as string).state).toBe("IDLE");
    } finally {
      await fresh.close();
    }
  });

  it("resolves the session per call — two roots stay independent in one process", async () => {
    const rootA = pipeRoot();
    const rootB = pipeRoot();
    await call("swg_pipeline_advance", { to: "CLARIFYING", root: rootA });
    const b = await callJson("swg_pipeline_status", { root: rootB });
    expect(b).toEqual({ state: "IDLE", legalNext: ["CLARIFYING"], blocked: [] });
    const a = await callJson("swg_pipeline_status", { root: rootA });
    expect(a.state).toBe("CLARIFYING");
    // status is read-only: root B was never written to disk.
    expect(existsSync(sessionFile(rootB))).toBe(false);
  });

  it("defaults root to the working directory when omitted", async () => {
    const root = pipeRoot();
    const prev = process.cwd();
    process.chdir(root);
    try {
      const status = await callJson("swg_pipeline_status", {});
      expect(status.state).toBe("IDLE");
      await call("swg_pipeline_advance", { to: "CLARIFYING" });
      expect(readSession(root).state).toBe("CLARIFYING");
    } finally {
      process.chdir(prev);
    }
  });
});

describe("swg_plan_coverage (v1-1.ws4)", () => {
  // A plan referencing a spec id that is no longer in the store cannot be
  // produced through swg_pipeline_record (binding validation rejects
  // unknown ids) — write the session directly, mirroring a plan recorded
  // before the spec was removed.
  const writePlanSession = (root: string, specIds: string[]) => {
    mkdirSync(join(root, ".superwagui"), { recursive: true });
    writeFileSync(
      sessionFile(root),
      JSON.stringify({
        state: "IMPLEMENTING",
        ctx: {
          designApproved: false,
          specIds: [],
          tasks: [{ task_id: "t1", title: "T1", files: [], spec_ids: specIds, verification: "pnpm test" }],
          overrides: [],
        },
      }),
    );
  };

  it("fails loudly when no plan is recorded", async () => {
    const root = pipeRoot();
    const storeRoot = pipeRoot();
    const store = SpecStore.open(storeRoot, { create: true });
    store.close();
    const res = await call("swg_plan_coverage", { root, store: storeRoot });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("no plan recorded");
  });

  it("reports unbound specs grouped by status and orphaned refs", async () => {
    const root = pipeRoot();
    const storeRoot = pipeRoot();
    const store = SpecStore.open(storeRoot, { create: true });
    store.upsert({ ...NODE, id: "req.bound" }, { by: "test" });
    store.upsert({ ...NODE, id: "req.free", title: "Free spec" }, { by: "test" });
    store.close();
    writePlanSession(root, ["req.bound", "req.ghost"]);
    const report = await callJson("swg_plan_coverage", { root, store: storeRoot });
    expect(report.unboundByStatus.generated.map((u: { id: string }) => u.id)).toEqual(["req.free"]);
    expect(report.orphaned).toEqual([{ id: "req.ghost", referencedBy: ["t1"] }]);
    expect(report.totals).toEqual({ specs: 2, planTasks: 1, unbound: 1, orphaned: 1 });
  });

  it("defaults the store to the project root (WS3)", async () => {
    const root = pipeRoot();
    try {
      const store = SpecStore.open(root, { create: true });
      store.upsert({ ...NODE, id: "req.bound" }, { by: "test" });
      store.close();
      writePlanSession(root, ["req.bound"]);
      // No `store` argument: the store must resolve at <root>/.superwagui/specs.
      const report = await callJson("swg_plan_coverage", { root });
      expect(report.totals).toEqual({ specs: 1, planTasks: 1, unbound: 0, orphaned: 0 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
