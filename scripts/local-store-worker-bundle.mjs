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
