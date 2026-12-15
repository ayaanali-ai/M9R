import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

/** Produces one self-contained CJS payload for a Worker with eval enabled. */
export function bundleLocalStoreWorker() {
  const { outputFiles } = buildSync({
    absWorkingDir: repoRoot,
    entryPoints: ["src/lib/native/local-store-worker-entry.ts"],
    tsconfig: "tsconfig.json",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    write: false,
    legalComments: "inline",
  });
  if (outputFiles.length !== 1) throw new Error("LocalStore worker must bundle to one CommonJS payload.");
  return outputFiles[0].text;
}

// Shared with the isolated packaged-store performance gate. The SEA embeds this bundle alone.
export function brokerBundleOptions() {
  return {
    absWorkingDir: repoRoot,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    define: { "import.meta.url": "__m9rBrokerUrl", __m9rStoreWorker: JSON.stringify(bundleLocalStoreWorker()) },
    banner: { js: 'const __m9rBrokerUrl = require("node:url").pathToFileURL(__filename).href;' },
    tsconfig: "tsconfig.json",
    logLevel: "silent",
    external: ["esbuild", "./local-store-worker-bundle.mjs"],
  };
}
