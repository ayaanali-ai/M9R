import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { verifyRuntimeBuildManifest } from "./engine-build-transaction.mjs";

if (process.cwd().toLowerCase() !== "c:\\runleak\\runleak")
  throw Error("Run install:dev in the designated folder C:\\RunLeak\\runleak.");
const read = path => readFileSync(path, "utf8").trim();
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const head = git("rev-parse", "HEAD");
function checkSource() {
  if (git("branch", "--show-current") !== read("scripts/trunk-branch.txt") || git("rev-parse", "HEAD") !== head || git("status", "--porcelain=v1"))
    throw Error("Use clean, committed trunk HEAD. Check git status and restart install:dev.");
  if (!git("tag", "--points-at", head, "--list", "release-*"))
    throw Error("Guard 5B requires an explicit local release-* tag on the reviewed HEAD before install.");
}
function run(name, program, args, env = process.env) {
  const start = performance.now();
  execFileSync(program, args, { stdio: "inherit", env, windowsHide: true });
  console.log(name + " passed in " + ((performance.now() - start) / 1000).toFixed(3) + " s");
}

checkSource();
run("npm run verify:push", process.execPath, [process.env.npm_execpath, "run", "verify:push"]);
const candidateId = new Date().toISOString().replace(/[:.]/g, "-") + "-" + head.slice(0, 8);
const dir = resolve(".workcache", "dev-install", candidateId);
const runtime = join(dir, "runtime"), cli = join(dir, "cli-dist"), pkg = join(dir, "package");
mkdirSync(dir, { recursive: true });
// build-engine regenerates CLI and both SEAs. Component receipts bind warm Cargo outputs to source, toolchain and hashes.
run("Engine", process.execPath, ["scripts/build-engine.mjs"], {
  ...process.env, M9R_ENGINE_OUTPUT_DIR: runtime, M9R_CLI_OUTPUT_DIR: cli, M9R_CANDIDATE_ARCHIVE_SYMBOLS: "1",
});
const built = verifyRuntimeBuildManifest(runtime, { exact: true });
if (built.source?.sourceCommit !== head || built.source.sourceDirty !== false)
  throw Error("Runtime provenance mismatch. Commit the changes and rebuild.");
run("Affected tests", process.execPath, ["--import", "./scripts/register-alias.mjs", "--test", "--test-concurrency=1",
  "scripts/guardrails.test.mjs", "scripts/engine-build-transaction.test.mjs", "scripts/runtime-install-transaction.test.ts",
  "scripts/runtime-build-identity.test.ts", "scripts/computer-use-program.test.ts", "scripts/computer-execution-loop.test.ts",
  "scripts/multiplayer-dispatch-fence.test.ts", "scripts/stage-operation-receipts.test.ts"]);
const ps = ["-NoProfile", "-NonInteractive", "-File"];
run("Package", "pwsh.exe", [...ps, "scripts/package-engine-release.ps1", "-Candidate", "-OutputDirectory", pkg,
  "-Version", JSON.parse(read("package.json")).version, "-RuntimeDirectory", runtime, "-CliDistDirectory", cli,
  "-AcceptedRuntimePath", join(runtime, "m9r-build-info.json")]);
const path = "package/m9r-engine-windows-x64.zip", zip = join(dir, path), sha256 = hash(zip);
if (!new RegExp("^" + sha256 + "\\s+\\*?m9r-engine-windows-x64\\.zip$", "i").test(read(zip + ".sha256")))
  throw Error("Package checksum mismatch. Rebuild without modifying the ZIP.");
const symbols = "symbols/m9r_overlay.pdb", pillSha256 = built.artifacts["m9r-overlay.exe"];
if (hash(join(runtime, "m9r-overlay.exe")) !== pillSha256) throw Error("Overlay hash mismatch. Rebuild the runtime.");
const receipt = join(dir, "dev-receipt.json");
writeFileSync(receipt, JSON.stringify({
  schemaVersion: 1, developmentOnly: true, releaseAcceptance: false, candidateId, sourceCommit: head, sourceDirty: false,
  buildMode: "pill-built-from-source", runtimeBuildId: built.buildId, pillSha256, package: { path, sha256 },
  overlaySymbols: { path: symbols, sha256: hash(join(dir, symbols)) },
  verified: { runtimeManifest: true, exactRuntimeArtifactSet: true, acceptedPillHash: true, packageChecksum: true },
}), { flag: "wx" });
checkSource();
run("Install", "pwsh.exe", [...ps, "scripts/install-m9r.ps1", "-AllowLocalCandidate", "-PackagePath", zip,
  "-CandidateReceiptPath", receipt, "-Yes"]);
const installed = verifyRuntimeBuildManifest(join(process.env.M9R_HOME?.trim() || join(homedir(), ".m9r"), "bin"));
if (installed.buildId !== built.buildId || installed.source?.sourceCommit !== head || installed.source.sourceDirty !== false ||
    JSON.stringify(installed.artifacts) !== JSON.stringify(built.artifacts))
  throw Error("Installed hashes or source identity differ. Inspect the installer log before retrying.");
const until = Date.now() + 30000;
while (true) {
  const health = await fetch("http://127.0.0.1:47821/health", { redirect: "error", signal: AbortSignal.timeout(2000) })
    .then(r => r.ok && r.json()).catch(() => null);
  if (health?.ok && health.buildId === built.buildId) break;
  if (Date.now() >= until) throw Error("Broker health did not match. Check the installed broker and port 47821.");
  await delay(500);
}
checkSource();
console.log("Verified /health", built.buildId, "HEAD", head, "artifacts", Object.keys(installed.artifacts).length);
