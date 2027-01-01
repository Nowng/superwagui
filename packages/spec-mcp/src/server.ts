import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  EdgeTypeSchema,
  SpecNodeSchema,
  SpecStore,
  SpecStoreError,
  checkSourcePathPrefix,
  computeCoverage,
  exportDossier,
  markdownToSpec,
  parseSpecNode,
  repairSpecStore,
  sampleForReview,
  scanWithExtractor,
  verifyStoreSpecs,
  type SpecNode,
  type Status,
} from "@superwagui/spec-core";
import {
  PIPELINE_STATES,
  NoPlanError,
  PipelineService,
  PlanCoverage,
  SessionCorruptError,
  SpecService,
  discoverProjectRoot,
  validatePlanBinding,
} from "@superwagui/app-service";
import { SUPERWAGUI_VERSION } from "@superwagui/core";
import type { PipelineState, TaskBinding } from "@superwagui/core";

// v1.6 A1: per-call store model — every tool resolves its own store root (an
// explicit `root` arg, else discoverProjectRoot() walking up from the working
// directory). There is no session `current` store; `stores` is a per-root open
// cache so repeated calls reuse one open store.
const stores = new Map<string, SpecStore>();

// Resolve a tool's store root: an explicit `root` wins; otherwise discover the
// project root (the nearest ancestor containing .superwagui/, else cwd).
function resolveRoot(root?: string): string {
  return root ?? discoverProjectRoot();
}

// Open (and cache) the store for a tool call, resolving the root via discovery
// when no explicit root is given.
function openStore(root?: string): SpecStore {
  const key = resolveRoot(root);
  let store = stores.get(key);
  if (!store) {
    store = SpecStore.open(key);
    stores.set(key, store);
  }
  return store;
}

// SpecService bound to the store resolved for this tool call (v1.6 A1).
function serviceFor(root?: string): SpecService {
  return new SpecService({ store: openStore(root) });
}

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function fail(error: unknown) {
  if (error instanceof SpecStoreError) {
    // Surface the machine-readable code alongside the message.
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ message: error.message, code: error.code }, null, 2) }],
      isError: true as const,
    };
  }
  return {
    content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }],
    isError: true as const,
  };
}

// v1.1 WS3: pipeline tools surface corrupt session files with the CLI's
// actionable wording (`session file corrupt: <path> — <raw message>`), not
// the raw loader exception text.
function pipelineFail(error: unknown) {
  if (error instanceof SessionCorruptError) {
    return {
      content: [{
        type: "text" as const,
        text: `session file corrupt: ${error.path} — ${error.message}. Fix or delete the file to start a fresh session; run \`spwg doctor\` for diagnostics.`,
      }],
      isError: true as const,
    };
  }
  return fail(error);
}

/**
 * Build the wagui MCP server with the 23 swg_ tools.
 * Thin handlers only: validation and business rules live in
 * @superwagui/spec-core and the shared @superwagui/app-service SpecService
 * and PipelineService (v1.1 WS1); handlers keep zod schemas and MCP
 * response shaping.
 */
export function createWaguiServer(): McpServer {
  const server = new McpServer({ name: "superwagui", version: SUPERWAGUI_VERSION });

  server.registerTool(
    "swg_store_open",
    {
      description:
        "Health check for a SpecStore (v1.6 A1): opens (or reuses) the store at the project root `root` (the directory containing .superwagui/; default: discovered by walking up from the working directory) and reports its spec count, sourceRoot, and any load warnings. With create:true, bootstraps a fresh store skeleton. Stateless — it does not set a hidden 'current' store; every tool resolves its own root via the optional `root` argument (default: discovery).",
      inputSchema: {
        root: z.string().optional(),
        sourceRoot: z.string().optional(),
        create: z.boolean().optional(),
      },
    },
    (args) => {
      try {
        const root = resolveRoot(args.root);
        const store = SpecStore.open(root, {
          ...(args.sourceRoot ? { sourceRoot: args.sourceRoot } : {}),
          create: args.create === true,
        });
        stores.set(root, store);
        return text({
          ok: true,
          root,
          specCount: store.list().length,
          sourceRoot: store.sourceRoot,
          sourceRootWasDefaulted: args.sourceRoot === undefined,
          sourceRootOrigin: store.sourceRootOrigin,
          loadWarnings: store.loadWarnings,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_get",
    {
      description: "Get one spec node by specId from the store (root defaults to the discovered project root).",
      inputSchema: { specId: z.string().min(1), root: z.string().optional() },
    },
    (args) => {
      try {
        const node = serviceFor(args.root).get(args.specId);
        if (!node) throw new SpecStoreError(`spec not found: ${args.specId}`, "not_found");
        return text(node);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_query",
    {
      description:
        "Structured filter over spec nodes by status, type, nature, or missing evidence. For word-based discovery, use swg_spec_search.",
      inputSchema: {
        status: z.array(z.string()).optional(),
        type: z.array(z.string()).optional(),
        nature: z.array(z.string()).optional(),
        missingEvidence: z.boolean().optional(),
        root: z.string().optional(),
      },
    },
    (args) => {
      try {
        return text(
          serviceFor(args.root).query({
            ...(args.status ? { status: args.status as Status[] } : {}),
            ...(args.type ? { type: args.type as SpecNode["type"][] } : {}),
            ...(args.nature ? { nature: args.nature as SpecNode["nature"][] } : {}),
            ...(args.missingEvidence !== undefined ? { missingEvidence: args.missingEvidence } : {}),
          }),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_search",
    {
      description:
        "Full-text (or substring fallback) search over spec node content. For attribute-based narrowing, use swg_spec_query.",
      inputSchema: { query: z.string().min(1), limit: z.number().int().positive().optional(), root: z.string().optional() },
    },
    (args) => {
      try {
        return text(serviceFor(args.root).search(args.query, args.limit ?? 50));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_upsert",
    {
      description:
        "Create or update a spec node. Idempotent per id; lifecycle gates enforced in core. " +
        "Review history is store-owned: on update an incoming node.review array is ignored, " +
        "manual review events are appended through the note interface (swg_spec_note / by+note).",
      inputSchema: {
        // W-5: expose the real SpecNode schema so tools/list teaches the shape
        // (ids, EARS enum, sources) up front instead of letting callers guess.
        node: SpecNodeSchema,
        body: z.string().optional(),
        by: z.string().optional(),
        note: z.string().optional(),
        root: z.string().optional(),
      },
    },
    (args) => {
      try {
        const node = parseSpecNode(args.node);
        return text(
          serviceFor(args.root).upsert(node, {
            ...(args.body !== undefined ? { body: args.body } : {}),
            ...(args.by !== undefined ? { by: args.by } : {}),
            ...(args.note !== undefined ? { note: args.note } : {}),
          }),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_transition",
    {
      description: "Transition a spec node through the lifecycle state machine.",
      inputSchema: { specId: z.string().min(1), to: z.string().min(1), by: z.string().optional(), note: z.string().optional(), root: z.string().optional() },
    },
    (args) => {
      try {
        serviceFor(args.root).transition(args.specId, args.to as Status, {
          ...(args.by !== undefined ? { by: args.by } : {}),
          ...(args.note !== undefined ? { note: args.note } : {}),
        });
        return text({ ok: true });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_link",
    {
      description: "Add (or remove) a typed edge from a spec node to another existing node.",
      inputSchema: {
        specId: z.string().min(1),
        edge: z.object({ type: EdgeTypeSchema, to: z.string().min(1) }),
        remove: z.boolean().optional(),
        root: z.string().optional(),
      },
    },
    (args) => {
      try {
        const service = serviceFor(args.root);
        // Defense in depth: the schema rejects unknown edge types, and the
        // handler guard keeps a bypassed call from persisting an edge that
        // would make the store unreadable on the next load (C1 fix).
        const edgeType = EdgeTypeSchema.safeParse(args.edge.type);
        if (!edgeType.success) {
          throw new SpecStoreError(
            `invalid edge type: ${args.edge.type} (expected one of ${EdgeTypeSchema.options.join(", ")})`,
            "invalid",
          );
        }
        const edge = { type: edgeType.data, to: args.edge.to };
        if (args.remove) service.unlink(args.specId, edge);
        else service.link(args.specId, edge);
        return text({ ok: true });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_spec_note",
    {
      description: "Append a review note to a spec node.",
      inputSchema: { specId: z.string().min(1), by: z.string().optional(), note: z.string().min(1), root: z.string().optional() },
    },
    (args) => {
      try {
        serviceFor(args.root).note(args.specId, {
          ...(args.by !== undefined ? { by: args.by } : {}),
          note: args.note,
        });
        return text({ ok: true });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_scan",
    {
      description:
        "Scan a repository for facts and write the facts file (default `<sourceRoot>/.superwagui/facts.json`). Tree-sitter by default for 13 built-in languages (c, cpp, javascript, typescript, python, go, java, rust, bash, php, ruby, verilog, perl); pass an extractor manifest for other languages. The result reports per-language counts plus a `skipped` map (extension → count of files no registered language covers) — check `skipped` when factCount looks unexpectedly low.",
      inputSchema: {
        sourceRoot: z.string().min(1),
        incremental: z.boolean().optional(),
        outPath: z.string().min(1).optional(),
        extractor: z
          .object({
            name: z.string().min(1),
            languages: z.array(z.string().min(1)).min(1),
            command: z.string().min(1),
            args: z.array(z.string()).default([]),
          })
          .optional(),
      },
    },
    (args) => {
      try {
        if (args.extractor) {
          return text(
            scanWithExtractor(
              args.sourceRoot,
              { ...args.extractor, description: "" },
              { ...(args.outPath ? { outPath: args.outPath } : {}) },
            ),
          );
        }
        // v1.1 WS1/T6: scan lives in the shared service (facts path
        // resolution included); the extractor branch stays surface-local.
        return text(
          new SpecService({}).scan({
            sourceRoot: args.sourceRoot,
            ...(args.incremental !== undefined ? { incremental: args.incremental } : {}),
            ...(args.outPath ? { outPath: args.outPath } : {}),
          }),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_coverage",
    {
      description:
        "Report spec coverage over function/macro facts: which facts no spec cites yet. " +
          "factsPath defaults to the store's source-root .superwagui/facts.json; missing or stale facts trigger an automatic rescan — a legacy facts/facts.json alone surfaces a migration hint instead.",
      inputSchema: {
        root: z.string().optional(),
        module: z.string().optional(),
        kind: z.enum(["function", "macro", "class"]).optional(),
        factsPath: z.string().optional(),
      },
    },
    (args) => {
      try {
        const store = openStore(args.root);
        // v1.1 WS1/T5: the shared SpecService owns the facts sequence
        // (W-9 path resolution, WS0 migration hint, B-3 stale auto-rescan);
        // this handler only formats the outcome. The hint stays ahead of the
        // rescan side effect, exactly like the pre-service behavior.
        const service = new SpecService({ store });
        const hint = args.factsPath ? null : service.migrationHint(store.sourceRoot, "swg_scan");
        if (hint) return text({ migrationHint: hint });
        const resolution = service.resolveFacts({
          sourceRoot: store.sourceRoot,
          ...(args.factsPath ? { factsPath: args.factsPath } : {}),
        });
        if (resolution.facts === null) {
          return text({
            denominator: 0,
            covered: 0,
            gaps: [],
            byModule: {},
            warning:
              "sourceRoot does not look like a code repo; skipped auto-scan (no facts.json written). Pass factsPath explicitly or fix the store's sourceRoot.",
          });
        }
        const facts = resolution.facts;
        const nodes = service.nodes();
        const report = computeCoverage(facts, nodes, {
          ...(args.module !== undefined ? { module: args.module } : {}),
          ...(args.kind !== undefined ? { kind: args.kind } : {}),
        });
        if (report.covered === 0 && report.denominator > 0) {
          const mismatch = checkSourcePathPrefix(
            facts.map((f) => f.file),
            nodes.flatMap((n) => n.sources.map((s) => s.path)),
          );
          if (mismatch) return text({ ...report, warning: mismatch });
        }
        return text(report);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_check_drift",
    {
      description:
        "Compare spec source digests against current code; reports changed/moved/missing drift and unverifiable (empty-digest) sources. " +
          "factsPath defaults to the store's source-root .superwagui/facts.json; missing or stale facts trigger an automatic rescan — a legacy facts/facts.json alone surfaces a migration hint instead.",
      inputSchema: {
        root: z.string().optional(),
        factsPath: z.string().optional(),
      },
    },
    (args) => {
      try {
        const store = openStore(args.root);
        // v1.1 WS1/T5: facts resolution (W-9/WS0/B-3) lives in SpecService;
        // driftGate runs it plus checkDrift. The hint stays ahead of the
        // rescan side effect, exactly like the pre-service behavior.
        const service = new SpecService({ store });
        const hint = args.factsPath ? null : service.migrationHint(store.sourceRoot, "swg_scan");
        if (hint) return text({ migrationHint: hint });
        const { report, resolution } = service.driftGate({
          sourceRoot: store.sourceRoot,
          ...(args.factsPath ? { factsPath: args.factsPath } : {}),
        });
        if (!report) {
          return text({
            clean: 0,
            unverifiableIds: [],
            drift: [],
            warning:
              "sourceRoot does not look like a code repo; skipped auto-scan (no facts.json written). Pass factsPath explicitly or fix the store's sourceRoot.",
          });
        }
        if (report.drift.length > 0 && report.drift.every((d) => d.kind === "missing")) {
          const mismatch = checkSourcePathPrefix(
            (resolution.facts ?? []).map((f) => f.file),
            service.nodes().flatMap((n) => n.sources.map((s) => s.path)),
          );
          if (mismatch) return text({ ...report, warning: mismatch });
        }
        return text(report);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_reverse_report",
    {
      description: "Report spec counts, unknown ids, and citation pass rate for a store root.",
      inputSchema: { root: z.string().optional() },
    },
    (args) => {
      try {
        const service = new SpecService({ store: openStore(args.root) });
        const nodes = service.nodes();
        return text({
          counts: service.counts(),
          unknownIds: nodes.filter((n) => n.status === "unknown").map((n) => n.id),
          passRate: verifyStoreSpecs(nodes, service.sourceRoot).passRate,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_verify_citations",
    {
      description:
        "Verify spec nodes' sources against their files; returns verdicts and pass rate. " +
        "Full mode (no sample/ids) verifies every node and returns {verdicts, passRate}. " +
        "Pass `ids` to verify specific nodes, or `sample` for a deterministic fidelity sample " +
        "(stratified by source file, seeded per root+UTC day); those modes return {ids, seed?, verdicts, passRate}.",
      inputSchema: {
        root: z.string().optional(),
        sample: z.number().int().positive().optional(),
        ids: z.array(z.string()).optional(),
      },
    },
    (args) => {
      try {
        const root = resolveRoot(args.root);
        const service = new SpecService({ store: openStore(root) });
        const allNodes = service.nodes();
        if (args.ids) {
          // Explicit ids: resolve each via the store; unknown ids fail loudly.
          const nodes = args.ids.map((id) => {
            const node = service.get(id);
            if (!node)
              throw new SpecStoreError(
                `unknown spec: ${id} (not in store; check root/sourceRoot or swg_spec_search)`,
                "not_found",
              );
            return node;
          });
          const report = verifyStoreSpecs(nodes, service.sourceRoot);
          return text({ ids: args.ids, verdicts: report.verdicts, passRate: report.passRate });
        }
        if (args.sample) {
          const sample = sampleForReview(allNodes, {
            sample: args.sample,
            seed: `${root}:${new Date().toISOString().slice(0, 10)}`,
          });
          const idSet = new Set(sample.ids);
          const nodes = allNodes.filter((node) => idSet.has(node.id));
          const report = verifyStoreSpecs(nodes, service.sourceRoot);
          return text({ ids: sample.ids, seed: sample.seed, verdicts: report.verdicts, passRate: report.passRate });
        }
        // Full mode: response shape unchanged for backward compatibility.
        return text(verifyStoreSpecs(allNodes, service.sourceRoot));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_export_dossier",
    {
      description:
        "Render a spec store into a portable dossier: a markdown report (index.md + modules/) and a self-contained HTML report (index.html), written flat into outDir. Requires .superwagui/specs/ under the project root (default: discovered from the working directory) and an explicit outDir; missing store or outDir is a tool error, never a silent empty dossier.",
      inputSchema: {
        root: z.string().optional(),
        // N4: outDir is required at the schema level (exportDossier already
        // rejects a missing outDir at runtime — enforce it in the schema too).
        outDir: z.string().min(1),
        format: z.enum(["md", "html", "both"]).optional(),
        generatedAt: z.string().optional(),
      },
    },
    (args) => {
      try {
        const { data, outputs } = exportDossier(resolveRoot(args.root), {
          ...(args.outDir !== undefined ? { outDir: args.outDir } : {}),
          ...(args.format !== undefined ? { format: args.format } : {}),
          ...(args.generatedAt !== undefined ? { generatedAt: args.generatedAt } : {}),
        });
        return text({
          items: data.counts.total,
          byStatus: data.counts.byStatus,
          outputs,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_review_queue",
    {
      description:
        "List specs in the review queue, filtered by status. Returns spec IDs with basic metadata. " +
        "Optional sampling for fidelity spot-checks.",
      inputSchema: {
        root: z.string().optional(),
        status: z.array(z.string()).optional(),
        limit: z.number().int().positive().optional(),
        sample: z.number().int().positive().optional(),
      },
    },
    (args) => {
      try {
        const root = resolveRoot(args.root);
        const service = new SpecService({ store: openStore(root) });
        const allNodes = service.nodes();
        
        // Filter by status (default: under_review)
        const statuses = args.status ?? ["under_review"];
        let filtered = allNodes.filter((node) => statuses.includes(node.status));
        
        // Apply sampling if requested
        if (args.sample && args.sample < filtered.length) {
          const sample = sampleForReview(filtered, {
            sample: args.sample,
            seed: `${root}:${new Date().toISOString().slice(0, 10)}`,
          });
          const idSet = new Set(sample.ids);
          filtered = filtered.filter((node) => idSet.has(node.id));
        }
        
        // Apply limit
        if (args.limit && args.limit < filtered.length) {
          filtered = filtered.slice(0, args.limit);
        }
        
        return text({
          count: filtered.length,
          specs: filtered.map((node) => ({
            id: node.id,
            title: node.title,
            status: node.status,
            confidence: node.confidence,
          })),
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_review_submit",
    {
      description:
        "Submit a review decision for a spec. 'confirm' transitions the spec to " +
        "'confirmed' (gated: all cited sources must exist on disk with a matching " +
        "digest). 'reject' transitions the spec to 'unknown' (the rework pool) and " +
        "requires a note with the reason. The decision is recorded as a review " +
        "event in the audit log.",
      inputSchema: {
        root: z.string().optional(),
        specId: z.string().min(1),
        decision: z.enum(["confirm", "reject"]),
        reviewer: z.string().min(1).default("agent"),
        note: z.string().optional(),
      },
    },
    (args) => {
      try {
        const service = new SpecService({ store: openStore(args.root) });
        const node = service.get(args.specId);
        if (!node) throw new SpecStoreError(`spec not found: ${args.specId}`, "not_found");

        if (args.decision === "reject" && !args.note) {
          throw new SpecStoreError("reject requires a note with the reason", "invalid");
        }

        // confirm -> confirmed (transition enforces the verified-source gate);
        // reject -> unknown (rework pool), never a silent delete.
        const newStatus = args.decision === "confirm" ? "confirmed" : "unknown";
        service.transition(args.specId, newStatus, {
          by: args.reviewer,
          note: args.note ?? `review ${args.decision}`,
        });

        return text({
          ok: true,
          specId: args.specId,
          decision: args.decision,
          newStatus,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_review_rework",
    {
      description:
        "Reverse a review decision (v1.1 WS2): transition a confirmed or unknown " +
        "spec back to 'under_review' so it re-enters the review queue — e.g. undo " +
        "a bulk confirm or a mistaken reject. superseded and deleted specs are " +
        "terminal and refuse rework (the core state machine is the single source " +
        "of legality). The rework is recorded as a review event in the audit log; " +
        "'reviewer' is required so every rework is attributable.",
      inputSchema: {
        root: z.string().optional(),
        specId: z.string().min(1),
        reviewer: z.string().min(1),
        note: z.string().optional(),
      },
    },
    (args) => {
      try {
        const service = new SpecService({ store: openStore(args.root) });
        const node = service.get(args.specId);
        if (!node) throw new SpecStoreError(`spec not found: ${args.specId}`, "not_found");

        // Thin shell over the core transition: legality (confirmed|unknown ->
        // under_review; terminal states refuse) is enforced by the state machine.
        service.transition(args.specId, "under_review", {
          by: args.reviewer,
          note: args.note ?? "review rework",
        });

        return text({
          ok: true,
          specId: args.specId,
          newStatus: "under_review",
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "swg_review_supersede",
    {
      description:
        "Supersede a spec with a new one (v1.1 WS2): create a new spec from a " +
        "markdown file (YAML frontmatter), attach an old→new 'supersedes' edge, " +
        "move the old spec to 'superseded', and put the new spec in the review " +
        "queue as 'under_review' regardless of the status its file claims. All " +
        "existence checks run before the first write. The old spec must be " +
        "confirmed — the core state machine is the single source of legality.",
      inputSchema: {
        root: z.string().optional(),
        specId: z.string().min(1),
        fromPath: z.string().min(1),
        reviewer: z.string().min(1),
        note: z.string().optional(),
      },
    },
    (args) => {
      try {
        const service = new SpecService({ store: openStore(args.root) });
        const old = service.get(args.specId);
        if (!old) throw new SpecStoreError(`spec not found: ${args.specId}`, "not_found");

        let fileText: string;
        try {
          fileText = readFileSync(args.fromPath, "utf8");
        } catch {
          throw new SpecStoreError(`cannot read spec file: ${args.fromPath}`, "invalid");
        }
        let parsed: ReturnType<typeof markdownToSpec>;
        try {
          parsed = markdownToSpec(fileText);
        } catch (error) {
          throw new SpecStoreError(
            `invalid spec file: ${(error as Error).message}`,
            "invalid",
          );
        }
        // v1.6 B1: the shared SpecService.supersede owns every remaining
        // precondition (not self, target id free, old status may retire) and
        // the writes, so a rejected supersede never leaves an orphaned new
        // spec or a dangling edge behind.
        service.supersede(args.specId, parsed.node, parsed.body, {
          by: args.reviewer,
          ...(args.note ? { note: args.note } : {}),
        });

        return text({
          ok: true,
          supersededId: args.specId,
          newId: parsed.node.id,
          newStatus: "under_review",
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  // v1.1 WS3/T9: pipeline lifecycle over MCP. Status and advance enforce the
  // same gates as the CLI (`spwg status` / `spwg advance`); the session is
  // resolved per call from <root>/.superwagui/session.json (default: cwd) —
  // these tools never depend on swg_store_open (spec v1-1.ws3.per-call-
  // resolution). Override is deliberately NOT exposed here (CLI-only human
  // friction, design §WS3).

  server.registerTool(
    "swg_pipeline_status",
    {
      description:
        "Report the pipeline lifecycle state: current state, legal next states, and the gates blocking each (read-only — never writes the session file). Resolves <root>/.superwagui/session.json per call (default: the working directory), independent of swg_store_open.",
      inputSchema: {
        root: z.string().min(1).optional(),
      },
    },
    async (args) => {
      try {
        return text(new PipelineService(resolveRoot(args.root)).status());
      } catch (error) {
        return pipelineFail(error);
      }
    },
  );

  server.registerTool(
    "swg_pipeline_advance",
    {
      description:
        "Advance the pipeline to the next state, enforcing the same gates as the CLI (`spwg advance <STATE>`). The session is persisted only on success; illegal transitions and gate-blocked attempts return the CLI's diagnostic (blocking gates with reasons). Override is deliberately not exposed here — use the CLI's `spwg override` (human friction is the design).",
      inputSchema: {
        to: z.string().min(1),
        root: z.string().min(1).optional(),
      },
    },
    async (args) => {
      try {
        if (!(PIPELINE_STATES as readonly string[]).includes(args.to)) {
          throw new Error(
            `unknown state: ${args.to} — legal states: ${PIPELINE_STATES.join(", ")}`,
          );
        }
        // v1.6 B2②: a corrupted/unreadable spec file must not silently pass the
        // pipeline gate. Surface skipped specs as a blocking error so the caller
        // repairs them first (swg_repair / `spwg repair`) instead of advancing
        // past incomplete data. A root with no spec store yet (a fresh project)
        // has nothing to warn about — the pipeline is independent of the spec
        // store — so the advance proceeds.
        const root = resolveRoot(args.root);
        let warningLines: string[] = [];
        try {
          warningLines = openStore(root).loadWarnings.map(
            (w) => `  - ${w.path}: ${w.reason}`,
          );
        } catch {
          // No spec store at this root — nothing to warn about.
        }
        if (warningLines.length > 0) {
          throw new Error(
            `pipeline advance blocked: ${warningLines.length} spec file(s) failed to load — ` +
              `run swg_repair (or \`spwg repair\`) first:\n` +
              warningLines.join("\n"),
          );
        }
        const service = new PipelineService(root);
        const outcome = service.advance(args.to as PipelineState);
        if (!outcome.result.ok) {
          throw new Error(
            service.describeAdvanceFailure(args.to as PipelineState, outcome.result),
          );
        }
        return text({
          ok: true,
          from: outcome.result.from,
          to: outcome.result.to,
          legalNext: outcome.pipeline.legalNext,
        });
      } catch (error) {
        return pipelineFail(error);
      }
    },
  );

  server.registerTool(
    "swg_pipeline_record",
    {
      description:
        "Record an upstream decision into the session (design | specs | plan | review), mirroring `spwg record` — parameters align with the CLI flags. `store` optionally validates spec ids (specs/plan) against a spec store; without it, ids bind unvalidated and the response says so loudly. design/review require a non-empty `by`.",
      inputSchema: {
        what: z.enum(["design", "specs", "plan", "review"]),
        root: z.string().min(1).optional(),
        by: z.string().optional(),
        ids: z.array(z.string()).optional(),
        store: z.string().min(1).optional(),
        file: z.string().min(1).optional(),
      },
    },
    async (args) => {
      try {
        const service = new PipelineService(resolveRoot(args.root));
        const by = (args.by ?? "").trim();
        const warnings: string[] = [];
        if (args.what === "design") {
          if (!by) throw new Error("record design requires --by <who> (non-empty)");
          service.recordDesignApproval(by);
          return text({ ok: true, recorded: "design", by, warnings });
        }
        if (args.what === "specs") {
          const ids = (args.ids ?? []).map((s) => s.trim()).filter(Boolean);
          if (ids.length === 0) throw new Error("record specs requires ids (non-empty)");
          if (args.store) {
            const known = new Set(
              new SpecService({ root: args.store }).nodes().map((n) => n.id),
            );
            const missing = ids.filter((id) => !known.has(id));
            if (missing.length > 0) {
              throw new Error(
                `unknown spec id(s) in store ${args.store}: ${missing.join(", ")}`,
              );
            }
          } else {
            warnings.push("ids are NOT validated against a spec store");
          }
          service.bindSpecs(ids, by || undefined);
          return text({ ok: true, recorded: "specs", bound: ids.length, warnings });
        }
        if (args.what === "plan") {
          if (!args.file) throw new Error("record plan requires file <plan.json>");
          if (!existsSync(args.file)) throw new Error(`file not found: ${args.file}`);
          let parsed: unknown;
          try {
            parsed = JSON.parse(readFileSync(args.file, "utf8"));
          } catch (error) {
            throw new Error(`invalid JSON: ${args.file} (${(error as Error).message})`);
          }
          if (!Array.isArray(parsed)) {
            throw new Error(`plan file must contain a JSON array of tasks: ${args.file}`);
          }
          const tasks = parsed as TaskBinding[];
          let knownSpecIds: string[];
          if (args.store) {
            knownSpecIds = new SpecService({ root: args.store }).nodes().map((n) => n.id);
          } else {
            knownSpecIds = service.load().context.specIds;
            warnings.push("spec ids are NOT validated against a spec store");
          }
          const binding = validatePlanBinding(tasks, knownSpecIds);
          if (!binding.ok) throw new Error(binding.errors.join("\n"));
          service.setPlan(tasks, by || undefined);
          return text({ ok: true, recorded: "plan", tasks: tasks.length, warnings });
        }
        // review
        if (!by) throw new Error("record review requires --by <who> (non-empty)");
        service.recordReviewDone(by);
        return text({ ok: true, recorded: "review", by, warnings });
      } catch (error) {
        return pipelineFail(error);
      }
    },
  );

  server.registerTool(
    "swg_plan_coverage",
    {
      description:
        "Plan↔spec traceability report (mirrors `spwg plan coverage`): unbound specs — in the store, referenced by no recorded plan task, grouped by status (deleted/superseded excluded) — plus plan-referenced spec ids absent from the store. `root` is the session root (default: cwd); `store` is the spec store root (default: <root>/.superwagui/specs). Fails loudly (isError) when no plan is recorded.",
      inputSchema: {
        root: z.string().min(1).optional(),
        store: z.string().min(1).optional(),
      },
    },
    async (args) => {
      try {
        const root = resolveRoot(args.root);
        const service = new PipelineService(root);
        const tasks = service.load().context.tasks;
        // Loud-failure (v1-1.ws4.coverage-loud-failure): never an empty report.
        if (tasks.length === 0) throw new NoPlanError();
        // WS3: args.store (when given) and root are both project roots —
        // SpecStore.open resolves <projectRoot>/.superwagui/specs itself.
        const storeRoot = args.store ?? root;
        const store = openStore(storeRoot);
        const report = new PlanCoverage({ tasks, store }).coverage();
        return text(report);
      } catch (error) {
        return pipelineFail(error);
      }
    },
  );

  // v1.6 B2③: diagnose (and optionally repair) malformed spec files that the
  // store skipped during load. Read-only by default; `fix: true` applies the
  // safe auto-repair (derive a missing/empty id from the filename) and reloads.
  server.registerTool(
    "swg_repair",
    {
      description:
        "Diagnose spec files the store skipped because they were malformed (B2). " +
        "Returns the scanned count, the issues (path/problem/suggestion/fixable), and " +
        "what was repaired. Read-only by default; pass fix=true to apply the safe " +
        "auto-repair (derive a missing/empty spec id from the filename) and reload the store.",
      inputSchema: {
        root: z.string().optional(),
        fix: z.boolean().optional(),
      },
    },
    (args) => {
      try {
        const store = openStore(args.root);
        const report = repairSpecStore(store, { fix: args.fix === true });
        return text(report);
      } catch (error) {
        return fail(error);
      }
    },
  );

  return server;
}