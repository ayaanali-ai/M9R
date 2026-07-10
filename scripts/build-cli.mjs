// Build the distributable OathLock CLI from the TypeScript source.
//
// Single source of truth: src/lib/oathlock-cli-core.ts + scripts/oathlock-cli.ts
// are transpiled (type-strip only, no bundling) into cli/dist/*.js as ESM, with
// the `@/` alias rewritten to a relative import and a shebang on the entry.
//
// Run from anywhere: paths resolve from this file, not the cwd. Used by
// `npm run build:cli` and by the cli package's `prepack` hook before `npm pack`.

import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(repoRoot, "cli", "dist");

const SHEBANG = "#!/usr/bin/env node\n";

function transpile(tsSource) {
  return ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      // Keep output clean; we are not bundling or down-leveling modules.
      removeComments: false,
    },
  }).outputText;
}

function build() {
  mkdirSync(outDir, { recursive: true });

  // 1. Bootstrap core — pure string/path logic; its only "@/" import is
  //    type-only and is erased by transpilation.
  const bootstrapTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-bootstrap-core.ts"), "utf8");
  writeFileSync(resolve(outDir, "oathlock-bootstrap-core.js"), transpile(bootstrapTs));

  // 2. Core — node-only imports plus the bootstrap-core alias to rewrite.
  const coreTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-cli-core.ts"), "utf8");
  const coreJs = transpile(coreTs).replace(
    /["']@\/lib\/oathlock-bootstrap-core["']/g,
    '"./oathlock-bootstrap-core.js"',
  );
  writeFileSync(resolve(outDir, "oathlock-cli-core.js"), coreJs);

  // 3. Entry — rewrite the "@/lib/oathlock-cli-core" alias to a relative import,
  //    then prepend the shebang so it runs as a bin.
  const entryTs = readFileSync(resolve(repoRoot, "scripts/oathlock-cli.ts"), "utf8");
  let entryJs = transpile(entryTs).replace(
    /["']@\/lib\/oathlock-cli-core["']/g,
    '"./oathlock-cli-core.js"',
  );
  if (!entryJs.startsWith(SHEBANG)) entryJs = SHEBANG + entryJs;
  const entryPath = resolve(outDir, "oathlock.js");
  writeFileSync(entryPath, entryJs);
  // Best-effort executable bit (npm also sets this on install).
  try {
    chmodSync(entryPath, 0o755);
  } catch {
    /* non-POSIX filesystem — npm handles the bit at install time */
  }

  console.log(`Built CLI -> ${outDir}`);
}

build();
