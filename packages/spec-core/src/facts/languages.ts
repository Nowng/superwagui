import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve, relative, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { computeDigest } from "../verify/digest.js";
import { FactNodeSchema } from "../models/facts.js";
import type { FactNode } from "../models/facts.js";

const require_ = createRequire(import.meta.url);
// The bundled CLI (bin/spwg.mjs) lives outside packages/spec-core, so a plain
// createRequire(import.meta.url) cannot see the grammar packages in a source
// checkout. Probe that location too; the first base that resolves wins.
// The base must end in a FILENAME (package.json): createRequire applies
// dirname() semantics, so a bare directory path would resolve from the
// PARENT directory and miss <root>/packages/spec-core/node_modules.
const nativeRequireBases: NodeRequire[] = [require_];
try {
  nativeRequireBases.push(
    createRequire(
      resolve(dirname(fileURLToPath(import.meta.url)), "../packages/spec-core", "package.json"),
    ),
  );
} catch {
  // Exotic module URL: keep the primary base only.
}

/** require() a native package (tree-sitter, a grammar) across candidate bases. */
function nativeRequire(pkg: string): unknown {
  let lastError: unknown;
  for (const req of nativeRequireBases) {
    try {
      return req(pkg);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Resolve a module path across candidate bases; null when no base can see it. */
function resolveModulePath(pkg: string): string | null {
  for (const req of nativeRequireBases) {
    try {
      return req.resolve(pkg);
    } catch {
      // Try the next base.
    }
  }
  return null;
}

/** tree-sitter with a descriptive failure (bare clones must not crash at import). */
function loadTreeSitter(): TSModule {
  try {
    return nativeRequire("tree-sitter") as TSModule;
  } catch (error) {
    throw new Error(
      "tree-sitter is not installed — run `pnpm install` in the superwagui package root to enable fact extraction.",
      { cause: error },
    );
  }
}

const queriesDir = fileURLToPath(new URL("./queries/", import.meta.url));

export type LanguageId =
  | "c"
  | "cpp"
  | "javascript"
  | "typescript"
  | "python"
  | "go"
  | "java"
  | "rust"
  | "bash"
  | "php"
  | "ruby"
  | "verilog"
  | "perl";

export interface LanguageSpec {
  id: LanguageId;
  extensions: string[];
  grammarPackage: string;
  /** Tree-sitter query source, loaded from queries/<id>.scm. */
  query: string;
  /** Named export of the grammar package to use; undefined = the module itself. */
  grammarExport?: string;
}

function loadQuery(id: LanguageId): string {
  return readFileSync(resolve(queriesDir, `${id}.scm`), "utf-8");
}

export const LANGUAGE_REGISTRY: Record<LanguageId, LanguageSpec> = {
  c: {
    id: "c",
    extensions: [".c", ".h"],
    grammarPackage: "tree-sitter-c",
    query: loadQuery("c"),
  },
  cpp: {
    id: "cpp",
    extensions: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx"],
    grammarPackage: "tree-sitter-cpp",
    query: loadQuery("cpp"),
  },
  javascript: {
    id: "javascript",
    extensions: [".js", ".mjs", ".cjs", ".jsx"],
    grammarPackage: "tree-sitter-javascript",
    query: loadQuery("javascript"),
  },
  typescript: {
    id: "typescript",
    extensions: [".ts", ".mts", ".cts", ".tsx"],
    grammarPackage: "tree-sitter-typescript",
    grammarExport: "typescript",
    query: loadQuery("typescript"),
  },
  python: {
    id: "python",
    extensions: [".py", ".pyi"],
    grammarPackage: "tree-sitter-python",
    query: loadQuery("python"),
  },
  go: {
    id: "go",
    extensions: [".go"],
    grammarPackage: "tree-sitter-go",
    query: loadQuery("go"),
  },
  java: {
    id: "java",
    extensions: [".java"],
    grammarPackage: "tree-sitter-java",
    query: loadQuery("java"),
  },
  rust: {
    id: "rust",
    extensions: [".rs"],
    grammarPackage: "tree-sitter-rust",
    query: loadQuery("rust"),
  },
  bash: {
    id: "bash",
    extensions: [".sh", ".bash"],
    grammarPackage: "tree-sitter-bash",
    query: loadQuery("bash"),
  },
  php: {
    id: "php",
    extensions: [".php"],
    grammarPackage: "tree-sitter-php",
    grammarExport: "php",
    query: loadQuery("php"),
  },
  ruby: {
    id: "ruby",
    extensions: [".rb"],
    grammarPackage: "tree-sitter-ruby",
    query: loadQuery("ruby"),
  },
  verilog: {
    id: "verilog",
    extensions: [".v", ".sv", ".vh", ".svh"],
    grammarPackage: "tree-sitter-systemverilog",
    query: loadQuery("verilog"),
  },
  perl: {
    id: "perl",
    extensions: [".pl", ".pm"],
    grammarPackage: "tree-sitter-perl",
    query: loadQuery("perl"),
  },
};

/** Resolve a language by file name (extension match, case-insensitive). */
export function languagesForFile(fileName: string): LanguageSpec | undefined {
  const ext = extname(fileName).toLowerCase();
  if (!ext) return undefined;
  for (const spec of Object.values(LANGUAGE_REGISTRY)) {
    if (spec.extensions.includes(ext)) return spec;
  }
  return undefined;
}

// --- tree-sitter structural types (the package d.ts uses `export = Parser`,
// which makes `import("tree-sitter").X` paths unreliable; we only use a few
// members, so structural typing keeps this simple.) ------------------------

interface TSNode {
  type: string;
  text: string;
  startPosition: { row: number };
  endPosition: { row: number };
  children: TSNode[];
  childForFieldName(name: string): TSNode | null;
}

interface TSQueryMatch {
  captures: { name: string; node: TSNode }[];
}

interface TSQuery {
  matches(root: TSNode): TSQueryMatch[];
}

interface TSParser {
  setLanguage(language: unknown): void;
  parse(input: string): { rootNode: TSNode };
}

interface TSModule {
  new (): TSParser;
  Query: new (language: unknown, source: string) => TSQuery;
}

// --- grammar / parser / query caches -------------------------------------

interface LoadedGrammar {
  language: unknown;
  query: TSQuery;
}

const grammarCache = new Map<LanguageId, LoadedGrammar>();

/** Grammar packages whose Node binding is ESM-with-top-level-await and cannot be `require`d. */
export const ESM_GRAMMAR_IDS: LanguageId[] = ["perl"];

/**
 * Fill `grammarCache` for ESM-only grammars via dynamic import, so the sync
 * extraction path (`loadGrammar`/`extractFacts`) keeps working unchanged.
 *
 * Failures here are NON-fatal: a bare clone (no node_modules) must still be
 * able to import this module and run every non-extraction command. The
 * descriptive failure surfaces at the point of use in `loadGrammar`
 * (Phase 5.5 lesson: a descriptive Error beats silently skipping files).
 */
export async function preloadGrammars(ids: LanguageId[] = ESM_GRAMMAR_IDS): Promise<void> {
  let ts: TSModule;
  try {
    ts = loadTreeSitter();
  } catch {
    return; // loadGrammar reports the failure descriptively when used.
  }
  for (const id of ids) {
    if (grammarCache.has(id)) continue;
    const spec = LANGUAGE_REGISTRY[id];
    const resolved = resolveModulePath(spec.grammarPackage);
    if (!resolved) continue; // Same policy: fail descriptively at point of use.
    let mod: Record<string, unknown>;
    try {
      mod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
    } catch {
      continue;
    }
    const language = spec.grammarExport ? mod[spec.grammarExport] : (mod.default ?? mod);
    grammarCache.set(id, { language, query: new ts.Query(language, spec.query) });
  }
}

await preloadGrammars();

function loadGrammar(spec: LanguageSpec): LoadedGrammar {
  const cached = grammarCache.get(spec.id);
  if (cached) return cached;
  
  let mod: Record<string, unknown>;
  try {
    mod = nativeRequire(spec.grammarPackage) as Record<string, unknown>;
  } catch (error) {
    throw new Error(
      `grammar ${spec.id} not installed — run \`pnpm install\` in the superwagui package root, or use an extractor manifest`,
      { cause: error },
    );
  }
  // tree-sitter-typescript exports { typescript, tsx }; other packages export
  // the language directly (module itself works with setLanguage).
  const language = spec.grammarExport ? mod[spec.grammarExport] : mod;
  const ts = loadTreeSitter();
  const query = new ts.Query(language, spec.query);
  const loaded = { language, query };
  grammarCache.set(spec.id, loaded);
  return loaded;
}

// --- fact extraction ------------------------------------------------------

const CAPTURE_KIND: Record<string, FactNode["kind"]> = {
  fn: "function",
  macro: "macro",
  include: "include",
  class: "block", // backward compat: classes map to block
  struct: "block",
  enum: "block",
  trait: "block",
  impl: "block",
  mod: "block",
  method: "function",
  interface: "block",
  singleton: "block",
  package: "block",
};

function findFirstNode(node: TSNode, type: string): TSNode | null {
  if (node.type === type) return node;
  for (const child of node.children) {
    const hit = findFirstNode(child, type);
    if (hit) return hit;
  }
  return null;
}

function factName(node: TSNode): string {
  const named = node.childForFieldName("name");
  if (named) return named.text;
  if (node.type === "preproc_include" || node.type === "include_compiler_directive") {
    // Name includes by their header text, e.g. `<sed.h>`, `"sed.h"`, `"sample_defs.vh"`.
    const lib =
      findFirstNode(node, "system_lib_string") ??
      findFirstNode(node, "string_literal") ??
      findFirstNode(node, "string") ??
      findFirstNode(node, "quoted_string");
    if (lib) return lib.text;
  }
  // tree-sitter-c puts a function's name under function_declarator, not on
  // the function_definition itself (no "name" field there). The declarator
  // can also nest under a pointer_declarator (`static char *foo(...)`), so
  // search recursively.
  if (node.type === "function_definition") {
    const decl = findFirstNode(node, "function_declarator");
    if (decl) {
      const ident =
        decl.children.find((c: { type: string }) => c.type === "identifier") ??
        findFirstNode(decl, "identifier");
      if (ident) return ident.text;
    }
    // Unknown attribute macros (e.g. `_GL_ATTRIBUTE_MALLOC`) make the
    // grammar split `char *read_label(void)` into a declaration plus a
    // function_definition whose name landed in a type_identifier child.
    const typeIdent = node.children.find(
      (c: { type: string }) => c.type === "type_identifier"
    );
    if (typeIdent) return typeIdent.text;
  }
  // SystemVerilog declarations are named through a nested `simple_identifier`
  // under a header node; the identifier itself is the fact's name.
  if (node.type === "simple_identifier") return node.text;
  // Perl field-anchored captures are the name token itself (bareword/package).
  if (node.type === "bareword" || node.type === "package") return node.text;
  const first = node.children.find((c: { type: string }) => c.type === "identifier");
  if (first) return first.text;
  return `${node.type}@${node.startPosition.row + 1}`;
}

/**
 * Extract verifiable facts from a source file using a language's tree-sitter
 * grammar and query. Same discipline as extract-c.ts: line ranges come from
 * the parse tree, digests are recomputed from the real file, ids are
 * `kind:name:startLine`.
 */
export function extractFacts(
  absPath: string,
  repoRoot: string,
  spec: LanguageSpec
): FactNode[] {
  const ts = loadTreeSitter();
  const { language, query } = loadGrammar(spec);
  const parser = new ts();
  parser.setLanguage(language);
  const source = readFileSync(absPath, "utf-8");
  const tree = parser.parse(source);

  const facts: FactNode[] = [];
  const seen = new Set<string>();
  for (const match of query.matches(tree.rootNode)) {
    for (const capture of match.captures) {
      const kind = CAPTURE_KIND[capture.name];
      if (!kind) continue;
      const node = capture.node;
      const startLine = node.startPosition.row + 1;
      const endLine = node.endPosition.row + 1;
      const id = `${kind}:${factName(node)}:${startLine}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const fact = FactNodeSchema.parse({
        id,
        kind,
        name: factName(node),
        file: relative(repoRoot, absPath).split("\\").join("/"),
        startLine,
        endLine,
        digest: computeDigest(absPath, startLine, endLine),
      });
      facts.push(fact);
    }
  }
  return facts;
}