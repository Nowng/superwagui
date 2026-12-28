// Build the zero-dependency bundles that `pi install` users run without npm
// install:
// - bin/spwg.mjs: the orchestration CLI
// - bin/spec-mcp.mjs: the MCP server declared by the root mcp.json (pi.mcp)
//
// Two details make the bundles work from a bare clone:
// 1. @superwagui/spec-core is aliased to SOURCE so the build never depends on
//    a stale (gitignored) packages/spec-core/dist.
// 2. languages.ts reads queries/<id>.scm relative to import.meta.url at module
//    load time, so the query files are copied next to the bundle (bin/queries).
//
// Native modules (tree-sitter, grammars) stay external: they are require()d
// at runtime with descriptive fail-fast messages at the point of use, never
// at import time. node:sqlite is a Node builtin (require'd at runtime via
// createRequire), so it needs no external entry and is never bundled.
import { build } from "esbuild";
import { chmodSync, cpSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const banner = {
  js: [
    "#!/usr/bin/env node",
    "import { createRequire as __swCreateRequire } from 'node:module';",
    "// yaml's CJS dist calls require('process'); ESM output has no global",
    "// require, so provide one built from this module's URL.",
    "const require = __swCreateRequire(import.meta.url);",
  ].join("\n"),
};

const alias = {
  "@superwagui/spec-core": resolve(root, "packages/spec-core/src/index.ts"),
};

const shared = {
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  banner,
  alias,
  logLevel: "info",
};

await build({
  ...shared,
  entryPoints: [resolve(root, "packages/orchestration/src/cli.ts")],
  outfile: resolve(root, "bin/spwg.mjs"),
  external: ["tree-sitter", "tree-sitter-*"],
});

await build({
  ...shared,
  entryPoints: [resolve(root, "packages/spec-mcp/src/index.ts")],
  outfile: resolve(root, "bin/spec-mcp.mjs"),
  external: ["tree-sitter", "tree-sitter-*"],
});

const queriesOut = resolve(root, "bin/queries");
rmSync(queriesOut, { recursive: true, force: true });
cpSync(resolve(root, "packages/spec-core/src/facts/queries"), queriesOut, {
  recursive: true,
});
chmodSync(resolve(root, "bin/spwg.mjs"), 0o755);
chmodSync(resolve(root, "bin/spec-mcp.mjs"), 0o755);