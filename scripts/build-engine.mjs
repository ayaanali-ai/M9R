// Build the self-contained M9R runtime: one executable for CLI/MCP and one
// separately supervised broker executable. Provider lifecycle hooks are not
// packaged; the broker owns provider processes directly.
// The engine builder always regenerates its selected CLI input before bundling.
// Output: engine/dist/m9r-engine.exe.

import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { publishRuntimeBuild, verifyRuntimeBuildManifest, writeRuntimeBuildManifest } from "./engine-build-transaction.mjs";
import { CUA_DRIVER_ARCHIVE_ASSETS, CUA_DRIVER_RUNTIME_ASSETS } from "./cua-runtime-assets.mjs";

// Git for Windows ships its own GNU tar earlier on PATH than the real Windows System32 bsdtar.
// GNU tar misparses a bare "C:\..." path as a remote "host:path" spec and cannot read .zip
// archives at all -- it fails with "Cannot connect to C: resolve failed", which looks like a
// network error but is purely a PATH-order collision between two different tar binaries. Calling
// the real one by its full path sidesteps that collision entirely, regardless of PATH order.
const systemTarExe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engineDir = join(root, "engine");
const output = resolve(process.env.M9R_ENGINE_OUTPUT_DIR || join(engineDir, "dist"));
const cliOutput = resolve(process.env.M9R_CLI_OUTPUT_DIR || join(root, "cli", "dist"));
const buildRoot = join(engineDir, `.m9r-engine-build-${process.pid}-${randomUUID()}`);
const out = join(buildRoot, "artifacts");
const work = join(buildRoot, "work");
// Keep all absolute CLI module paths embedded in the SEA bundle stable across
// normal and candidate builds. Candidate output itself remains isolated, but
// the temporary bundle input has one fixed path so equivalent source does not
// produce staging-directory-specific executable bytes.
const stableCliOutput = join(engineDir, ".m9r-engine-cli-input");
// Node SEA records the absolute `main` path in its embedded metadata. Keep
// that path stable across UUID-named staging directories so identical source
// produces identical m9r-engine.exe bytes.
const stableEngineBundle = join(engineDir, ".m9r-engine-bundle.cjs");
// Flow guard 4A: the pill is built from source on every single build, with
// no committed static binary and no separate manual "accept" step to forget.
// (A prior design copied a committed release-assets/accepted-ui/m9r-overlay.exe
// instead -- that exact gap is what let a real pill source fix sit committed
// but never actually ship, discovered live on 2026-11-11.)
if (process.env.M9R_OVERLAY_EXE) {
  throw new Error("M9R_OVERLAY_EXE is not a supported build input. The pill is always built from overlay/ source.");
}
const overlayExe = join(root, "overlay", "src-tauri", "target", "release", "m9r-overlay.exe");
const overlayPdbPaths = ["m9r_overlay.pdb", "m9r-overlay.pdb"].map((name) => join(dirname(overlayExe), name));
const overlaySymbolsName = "m9r_overlay.pdb";
const stagedOverlaySymbols = join(work, overlaySymbolsName);
const archiveCandidateSymbols = process.env.M9R_CANDIDATE_ARCHIVE_SYMBOLS === "1";
const exeName = process.platform === "win32" ? "m9r-engine.exe" : "m9r-engine";
const brokerBundle = join(cliOutput, "m9r-web-broker.cjs");
const brokerExeName = process.platform === "win32" ? "m9r-web-broker.exe" : "m9r-web-broker";
const cuaDriverVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).dependencies?.["@trycua/cua-driver"];
if (typeof cuaDriverVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(cuaDriverVersion)) {
  throw new Error("The pinned Cua Driver dependency must be a stable semver release.");
}
// Official SHA-256 for cua-driver-rs-v0.37.0-windows-x86_64-binary.zip.
const cuaDriverArchiveSha256 = "40481b55073f1225b0010235b30217bd640ef1f323e982aec0a5f6131d3e4a99";
const cuaDriverArchiveUrl = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${cuaDriverVersion}/cua-driver-rs-${cuaDriverVersion}-windows-x86_64-binary.zip`;

// These are recoverable, owner-reviewed local evidence roots. They are not
// source and must not make an otherwise committed release appear dirty, but
// the list is deliberately narrow so an unexpected untracked source file
// still blocks a clean runtime build.
const heldLocalProvenancePatterns = [
  /^\.m9r-(?:live-activation|recovery-quarantine|runtime-package|coordinator-worker|web-broker|installer)-[^/]+(?:\/|$)/i,
  /^\.codex-stage-build-[^/]+(?:\/|$)/i,
  // Codex may leave an empty local scratch root while reviewing or promoting
  // a candidate. It is evidence/workspace state, never release source.
  /^\.codex-temp(?:\/|$)/i,
  /^\.codex-verify-temp(?:\/|$)/i,
  /^\.opencode(?:\/|$)/i,
  /^\.test-tmp(?:-[^/]+)?(?:\/|$)/i,
  /^\.test-temp(?:-[^/]+)?(?:\/|$)/i,
  /^\.tmp(?:\/|$)/i,
  /^engine(?:\/|$)/i,
  /^docs\/research(?:\/|$)/i,
  // These are private planning/tracker documents. They are intentionally
  // kept outside the public release commit and must not turn a verified
  // source checkout into a dirty runtime solely because progress was logged.
  /^docs\/M9R_(?:CUMULATIVE_RELIABILITY_AND_DEMO_TRACKER_2026-10-10|MASTER_LIST_2\.1)\.md$/i,
  /^m9r-clean-cutover-[^/]+(?:\/|$)/i,
  /^m9r-release-package-[^/]+(?:\/|$)/i,
  /^m9r-runtime-clean-[^/]+(?:\/|$)/i,
  // The current-release evidence root is retained for rollback/audit and is
  // never part of the packaged source tree.
  /^\.m9r-release-current-[^/]+(?:\/|$)/i,
  /^scratchpad(?:\/|$)/i,
  // Local incident traces and diagnostic scripts are retained evidence, not
  // release source; they must not make a committed runtime fingerprint dirty.
  /^diagnostics(?:\/|$)/i,
  /^\.artifact-scratch(?:\/|$)/i,
  /^baseline-input-test\.log$/i,
  /^docs\/Convenience_Store_Replacement_Plan\.docx$/i,
  /^public\/reference-innerwebs\/m9r-logo-transparent\.png$/i,
];

function isHeldLocalProvenancePath(path) {
  const normalized = path.replaceAll("\\", "/");
  return heldLocalProvenancePatterns.some((pattern) => pattern.test(normalized));
}

const cliBuild = spawnSync(process.execPath, [join(root, "scripts", "build-cli.mjs")], {
  cwd: root,
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
});
if (cliBuild.error || cliBuild.status !== 0) {
  throw new Error(`The CLI build failed before engine packaging (exit ${cliBuild.status ?? "unknown"}).`, { cause: cliBuild.error });
}
if (!existsSync(join(cliOutput, "m9r.js")) || !existsSync(brokerBundle)) {
  throw new Error(`The engine builder did not produce complete CLI inputs at ${cliOutput}.`);
}
rmSync(stableCliOutput, { recursive: true, force: true });
cpSync(cliOutput, stableCliOutput, { recursive: true });
const stableBrokerBundle = join(stableCliOutput, "m9r-web-broker.cjs");
if (!existsSync(join(stableCliOutput, "m9r.js")) || !existsSync(stableBrokerBundle)) {
  throw new Error("The stable CLI bundle input is incomplete; refusing to build a SEA runtime.");
}
rmSync(work, { recursive: true, force: true });
for (const name of [exeName, brokerExeName, ...(process.platform === "win32" ? ["m9r-native-input-host.exe", "m9r-overlay.exe"] : [])]) {
  rmSync(join(out, name), { force: true });
}
const postjectCli = join(root, "node_modules", "postject", "dist", "cli.js");
if (!existsSync(postjectCli)) throw new Error("postject is missing; install the locked development dependencies before building the engine.");
// Capture source provenance before creating the builder's own temporary staging
// directory. Otherwise the build would report every otherwise-clean checkout as
// dirty because `engine/.m9r-engine-build-*/` exists during this check.
const provenance = sourceProvenance();
mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });

function buildSeaExecutable(main, executable, label) {
  const config = join(work, `${label}-sea-config.json`);
  const blob = join(work, `${label}.blob`);
  writeFileSync(config, JSON.stringify({ main, output: blob, disableExperimentalSEAWarning: true }));
  let result = spawnSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error(`Could not create the ${label} SEA blob.`, { cause: result.error });

  copyFileSync(process.execPath, executable);
  result = spawnSync(process.execPath, [postjectCli, executable, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", ...(process.platform === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : [])], { stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error(`Could not inject the ${label} SEA blob.`, { cause: result.error });
}

function sourceProvenance() {
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  if (commit.error || commit.status !== 0) throw new Error("Cannot determine the source commit; refusing to build an unidentified runtime.", { cause: commit.error });
  const sourceCommit = String(commit.stdout).trim();
  if (!/^[a-f0-9]{40}$/i.test(sourceCommit)) throw new Error("Git returned an invalid source commit; refusing to build an unidentified runtime.");
  // Compare content, not the status command's cached file metadata. Native
  // packaging tools can touch a tracked file's mtime without changing bytes;
  // `git status --porcelain` can then report a false dirty build even though
  // the committed source is unchanged. Keep untracked source/artifact paths in
  // the decision, but collapse ignored directories so large runtime evidence
  // trees cannot overflow spawnSync's buffer.
  const runGitCleanCheck = (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 });
    if (result.error || (result.status !== 0 && result.status !== 1)) {
      throw new Error("Cannot determine source cleanliness; refusing to build an unidentified runtime.", { cause: result.error });
    }
    return result;
  };
  // The private tracker is intentionally allowed to advance alongside a
  // release without becoming part of that release's source fingerprint.
  // Exclude only those two exact tracked paths; every other tracked change
  // remains a hard dirty-build failure.
  const privateTrackerExclusions = [
    ":(exclude)docs/M9R_CUMULATIVE_RELIABILITY_AND_DEMO_TRACKER_2026-10-10.md",
    ":(exclude)docs/M9R_MASTER_LIST_2.1.md",
  ];
  const worktreeDiff = runGitCleanCheck(["diff", "--quiet", "--no-ext-diff", "--ignore-submodules", "--", ".", ...privateTrackerExclusions]);
  const indexDiff = runGitCleanCheck(["diff", "--cached", "--quiet", "--no-ext-diff", "--ignore-submodules", "--", ".", ...privateTrackerExclusions]);
  const untracked = runGitCleanCheck(["ls-files", "--others", "--exclude-standard", "--directory"]);
  const untrackedPaths = String(untracked.stdout).split(/\r?\n/g).map((path) => path.trim()).filter(Boolean);
  const heldLocalEvidence = untrackedPaths.filter(isHeldLocalProvenancePath);
  const untrackedSource = untrackedPaths.filter((path) => !isHeldLocalProvenancePath(path));
  if (heldLocalEvidence.length > 0) {
    console.log(`Excluded ${heldLocalEvidence.length} retained local-evidence root(s) from source provenance.`);
  }
  const sourceDirty = worktreeDiff.status === 1 || indexDiff.status === 1 || untrackedSource.length > 0;
  return { sourceCommit, sourceDirty };
}

function archiveDirectBuildOverlaySymbols(manifest) {
  const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  const pdbSha256 = sha256(stagedOverlaySymbols);
  // A subsequent build can replace the runtime output. Keep symbol pairs keyed
  // by runtime identity and PDB digest in a sibling directory outside it.
  const archiveRoot = join(dirname(output), `${basename(output)}-symbols`, manifest.buildId);
  const archive = join(archiveRoot, pdbSha256);
  const receiptName = "overlay-symbols.json";
  const receipt = `${JSON.stringify({
    schemaVersion: 1,
    ...manifest.source,
    runtimeBuildId: manifest.buildId,
    pillSha256: manifest.artifacts["m9r-overlay.exe"],
    overlaySymbols: { path: overlaySymbolsName, sha256: pdbSha256 },
  }, null, 2)}\n`;
  if (existsSync(archive)) {
    if (readFileSync(join(archive, receiptName), "utf8") !== receipt || sha256(join(archive, overlaySymbolsName)) !== pdbSha256) {
      throw new Error(`Existing overlay symbol archive differs from the verified build: ${archive}`);
    }
    return archive;
  }
  mkdirSync(archiveRoot, { recursive: true });
  const pending = mkdtempSync(join(archiveRoot, ".pending-"));
  try {
    copyFileSync(stagedOverlaySymbols, join(pending, overlaySymbolsName));
    writeFileSync(join(pending, receiptName), receipt);
    renameSync(pending, archive);
  } finally {
    rmSync(pending, { recursive: true, force: true });
  }
  return archive;
}

// The dispatcher: SEA argv is [exe, exe, ...args]; shift so both programs see the argv they were written for.
const mcpJs = join(stableCliOutput, "m9r-mcp.js").split(String.fromCharCode(92)).join("/");
const devMcpJs = join(stableCliOutput, "dev-mcp-server.js").split(String.fromCharCode(92)).join("/");
const cliJs = join(stableCliOutput, "m9r.js").split(String.fromCharCode(92)).join("/");
const entry = join(work, "entry.mjs");
try {
writeFileSync(entry, `
const args = process.argv.slice(2);
const isLegacyHook = args[0] === "m9r-hook" || args[0] === "hook";
const isMcp = !isLegacyHook && args[0] === "mcp";
const isDevMcp = !isLegacyHook && !isMcp && args[0] === "dev-mcp-server";
if (isLegacyHook) {
  console.error("The legacy provider hook path has been removed. Start the M9R-owned broker instead.");
  process.exit(2);
}
process.argv = [process.argv[0], process.argv[0], ...(isMcp || isDevMcp ? args.slice(1) : args)];
(isMcp ? import(${JSON.stringify(mcpJs)}) : isDevMcp ? import(${JSON.stringify(devMcpJs)}) : import(${JSON.stringify(cliJs)})).catch((e) => { console.error(e); process.exit(1); });
`);

const bundleResult = await build({
  // Feed the generated dispatcher through esbuild's virtual stdin instead of
  // an absolute staging-path entry point. Esbuild preserves that entry path
  // in a source marker inside the SEA bundle; the staging directory is UUID-
  // named, so embedding it made byte-identical builds produce different
  // m9r-engine.exe hashes and therefore different runtime build IDs.
  stdin: {
    contents: readFileSync(entry, "utf8"),
    resolveDir: root,
    sourcefile: "m9r-engine-entry.mjs",
    loader: "js",
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  logLevel: "warning",
  // import.meta.url is used by the CLI for locating itself; SEA has no file URL, so point it at the exe.
  define: { "import.meta.url": "__m9rUrl" },
  banner: { js: 'const __m9rUrl = require("node:url").pathToFileURL(process.execPath).href;' },
  // Keep the non-standalone CLI's lazy Node import external. In the SEA engine, the standalone runtime resolver
  // instead starts the separately packaged m9r-web-broker.exe beside the engine.
  external: ["./m9r-web-broker"],
});
if (bundleResult.outputFiles.length !== 1) throw new Error("The engine bundle did not produce exactly one output file.");
rmSync(stableEngineBundle, { force: true });
writeFileSync(stableEngineBundle, bundleResult.outputFiles[0].text);

const exe = join(out, exeName);
buildSeaExecutable(stableEngineBundle, exe, "engine");
const brokerExe = join(out, brokerExeName);
buildSeaExecutable(stableBrokerBundle, brokerExe, "web-broker");
const cargoEnv = { ...process.env, PATH: `${process.env.PATH}${process.platform === "win32" ? ";" : ":"}${join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".cargo", "bin")}` };
// The visible-tab click path must use trusted OS input. Ship its Windows-only Native Messaging host beside the engine.
if (process.platform === "win32") {
  const r = spawnSync("cargo", ["build", "--release"], { cwd: join(root, "native-input-host"), env: cargoEnv, stdio: "inherit" });
  if (r.error || r.status !== 0) throw new Error("The native input host build failed.", { cause: r.error });
  copyFileSync(join(root, "native-input-host", "target", "release", "m9r-native-input-host.exe"), join(out, "m9r-native-input-host.exe"));

  // Flow guard 4A: build the pill from its own source every time, same as
  // every other binary in this pipeline -- no committed binary, no separate
  // acceptance step that can silently fall out of sync with what's committed.
  rmSync(overlayExe, { force: true });
  for (const path of overlayPdbPaths) rmSync(path, { force: true });
  // Deleting the final .exe above forces a relink, but NOT a re-embed: Tauri reads
  // frontendDist (the pill's fresh vite output) inside its own build-script/codegen step,
  // and Cargo's incremental cache for that step does not reliably invalidate just because
  // files under frontendDist changed on disk -- confirmed live, 2026-12-02: a real pill UI
  // change (a new Settings section) built, installed, and ran with zero errors, while the
  // compiled m9r-overlay.exe silently kept serving the PREVIOUS pill build. Force it by
  // deleting this crate's own build-script output and fingerprint dirs so Cargo reruns
  // codegen against the just-built frontendDist every time, without nuking the whole
  // target/ dir (which would force a full relink of every dependency, not just this crate).
  for (const cacheDir of ["build", ".fingerprint"]) {
    const dir = join(root, "overlay", "src-tauri", "target", "release", cacheDir);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith("m9r-overlay-")) rmSync(join(dir, entry), { recursive: true, force: true });
    }
  }
  const pillBuild = spawnSync("npm", ["run", "build"], { cwd: join(root, "overlay"), env: cargoEnv, stdio: "inherit", shell: true });
  if (pillBuild.error || pillBuild.status !== 0) throw new Error("The pill (overlay) build failed.", { cause: pillBuild.error });
  if (!existsSync(overlayExe)) throw new Error(`Pill build did not produce ${overlayExe}.`);
  copyFileSync(overlayExe, join(out, "m9r-overlay.exe"));
  const generated = overlayPdbPaths.filter((path) => existsSync(path));
  if (generated.length !== 1) throw new Error("The Windows overlay build must produce exactly one fresh PDB.");
  copyFileSync(generated[0], stagedOverlaySymbols);
  const verifiedSymbols = spawnSync(join(out, "m9r-native-input-host.exe"), [
    "--verify-overlay-symbols", join(out, "m9r-overlay.exe"), stagedOverlaySymbols,
  ], { stdio: "inherit", windowsHide: true, timeout: 15_000 });
  if (verifiedSymbols.error || verifiedSymbols.status !== 0) {
    throw new Error("The Windows overlay PDB does not have a verified GUID and age match.", { cause: verifiedSymbols.error });
  }

  // Keep the JavaScript SDK and native bindings beside the executable, and include
  // Cua's separately built DPI-aware Windows daemon. M9R must use the daemon path
  // for the OS cursor overlay; the in-process Node runtime is DPI-virtualized on
  // scaled Windows displays.
  const cuaRuntimeRoot = join(out, "cua-driver-runtime");
  const cuaRuntime = join(cuaRuntimeRoot, "node_modules");
  rmSync(cuaRuntimeRoot, { recursive: true, force: true });
  for (const packageName of [
    "@trycua/cua-driver",
    "@trycua/cua-driver-win32-x64-msvc",
    "@ubjs/core",
    "@ubjs/node",
    "@ubjs/node-win32-x64-msvc",
  ]) {
    const source = join(root, "node_modules", packageName);
    if (!existsSync(source)) throw new Error(`Cua Driver release dependency is missing: ${packageName}. Install the locked root dependencies first.`);
    const destination = join(cuaRuntime, packageName);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(source, destination, { recursive: true });
  }
  const driverDll = join(cuaRuntime, "@trycua", "cua-driver-win32-x64-msvc", "cua_driver_sdk.dll");
  const driverAddon = join(cuaRuntime, "@trycua", "cua-driver-win32-x64-msvc", "cua_driver_node_runtime.node");
  const ubjsAddon = join(cuaRuntime, "@ubjs", "node-win32-x64-msvc", "uniffi-runtime-napi.win32-x64-msvc.node");
  for (const required of [driverDll, driverAddon, ubjsAddon]) {
    if (!existsSync(required)) throw new Error(`Cua Driver release binary is missing: ${required}`);
  }

  const installedDriverPackage = JSON.parse(readFileSync(join(cuaRuntime, "@trycua", "cua-driver", "package.json"), "utf8"));
  if (installedDriverPackage.version !== cuaDriverVersion) {
    throw new Error(`The JavaScript Cua Driver package is ${installedDriverPackage.version}; the Windows runtime is pinned to ${cuaDriverVersion}.`);
  }

  const archiveRoot = join(root, ".workcache", "cua-driver-release", cuaDriverVersion);
  const archivePath = join(archiveRoot, `cua-driver-rs-${cuaDriverVersion}-windows-x86_64-binary.zip`);
  mkdirSync(archiveRoot, { recursive: true });
  if (!existsSync(archivePath)) {
    console.log(`Downloading pinned Cua Driver ${cuaDriverVersion} Windows daemon...`);
    const response = await fetch(cuaDriverArchiveUrl, { redirect: "follow" });
    if (!response.ok) throw new Error(`Could not download Cua Driver ${cuaDriverVersion} (${response.status} ${response.statusText}).`);
    writeFileSync(archivePath, Buffer.from(await response.arrayBuffer()));
  }
  const archiveHash = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
  if (archiveHash !== cuaDriverArchiveSha256) {
    throw new Error(`Cua Driver ${cuaDriverVersion} Windows archive checksum mismatch: ${archiveHash}. Refusing to package an unverified daemon.`);
  }
  const archiveEntries = spawnSync(systemTarExe, ["-tf", archivePath], { encoding: "utf8", windowsHide: true });
  if (archiveEntries.status !== 0) throw new Error(`Could not list the verified Cua Driver archive: ${archiveEntries.stderr || archiveEntries.stdout}`);
  const entries = archiveEntries.stdout.trim().split(/\r?\n/).filter(Boolean).sort();
  if (JSON.stringify(entries) !== JSON.stringify([...CUA_DRIVER_ARCHIVE_ASSETS].sort())) {
    throw new Error(`Cua Driver ${cuaDriverVersion} archive contents changed; review before packaging. Found: ${entries.join(", ")}`);
  }
  const extractedRoot = join(work, `cua-driver-${cuaDriverVersion}-windows`);
  rmSync(extractedRoot, { recursive: true, force: true });
  mkdirSync(extractedRoot, { recursive: true });
  const extraction = spawnSync(systemTarExe, ["-xf", archivePath, "-C", extractedRoot], { stdio: "inherit", windowsHide: true });
  if (extraction.status !== 0) throw new Error(`Could not extract verified Cua Driver ${cuaDriverVersion} Windows files.`);
  const binaryRoot = join(cuaRuntimeRoot, "bin");
  mkdirSync(binaryRoot, { recursive: true });
  for (const asset of CUA_DRIVER_RUNTIME_ASSETS) {
    const source = join(extractedRoot, asset);
    if (!existsSync(source)) throw new Error(`Verified Cua Driver archive is missing ${asset}.`);
    copyFileSync(source, join(binaryRoot, asset));
  }

  console.log(`Packaged Cua Driver ${cuaDriverVersion} Windows standalone host (SHA-256 verified).`);
}

writeRuntimeBuildManifest(out, undefined, provenance);
const stagedIdentity = verifyRuntimeBuildManifest(out, { exact: true });
const directSymbolsArchive = process.platform === "win32" && !archiveCandidateSymbols
  ? archiveDirectBuildOverlaySymbols(stagedIdentity)
  : undefined;
const publishedIdentity = publishRuntimeBuild(out, output);
if (publishedIdentity.buildId !== stagedIdentity.buildId) throw new Error("Published runtime identity differs from its staged artifact hashes.");
if (process.platform === "win32" && archiveCandidateSymbols) {
  const symbols = join(dirname(output), "symbols");
  mkdirSync(symbols, { recursive: true });
  copyFileSync(stagedOverlaySymbols, join(symbols, overlaySymbolsName));
}
if (directSymbolsArchive) console.log(`Archived verified overlay symbols at ${directSymbolsArchive}.`);
console.log(`Built ${join(output, exeName)} (${Math.round(readFileSync(join(output, exeName)).length / 1e6)} MB)`);
console.log(`Built ${join(output, brokerExeName)} (${Math.round(readFileSync(join(output, brokerExeName)).length / 1e6)} MB)`);
console.log(`Runtime build identity ${publishedIdentity.buildId} verified across ${Object.keys(publishedIdentity.artifacts).length} files.`);
console.log(`Runtime source ${provenance.sourceCommit} (${provenance.sourceDirty ? "dirty" : "clean"}).`);
if (process.platform === "win32") console.log(`Packaged ${join(output, "m9r-overlay.exe")}, built fresh from overlay/ source this run.`);
} finally {
  rmSync(buildRoot, { recursive: true, force: true });
    rmSync(stableEngineBundle, { force: true });
    rmSync(stableCliOutput, { recursive: true, force: true });
}
