// Build the zero-dependency CLI bundle (bin/sw.mjs) that `pi install` users
// run without npm install.
//
// Two details make the bundle work from a bare clone:
// 1. @superwagui/spec-core is aliased to SOURCE so the build never depends on
//    a stale (gitignored) packages/spec-core/dist.
// 2. languages.ts reads queries/<id>.scm relative to import.meta.url at module
//    load time, so the query files are copied next to the bundle (bin/queries).
//
// Native modules (better-sqlite3, tree-sitter, grammars) stay external: they
// are require()d at runtime with descriptive fail-fast messages at the point
// of use, never at import time.
import { build } from "esbuild";
import { chmodSync, cpSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  absWorkingDir: root,
  entryPoints: [resolve(root, "packages/orchestration/src/cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  outfile: resolve(root, "bin/sw.mjs"),
  banner: {
    js: [
      "#!/usr/bin/env node",
      "import { createRequire as __swCreateRequire } from 'node:module';",
      "// yaml's CJS dist calls require('process'); ESM output has no global",
      "// require, so provide one built from this module's URL.",
      "const require = __swCreateRequire(import.meta.url);",
    ].join("\n"),
  },
  external: ["better-sqlite3", "tree-sitter", "tree-sitter-*"],
  alias: {
    "@superwagui/spec-core": resolve(root, "packages/spec-core/src/index.ts"),
  },
  logLevel: "info",
});

const queriesOut = resolve(root, "bin/queries");
rmSync(queriesOut, { recursive: true, force: true });
cpSync(resolve(root, "packages/spec-core/src/facts/queries"), queriesOut, {
  recursive: true,
});
chmodSync(resolve(root, "bin/sw.mjs"), 0o755);