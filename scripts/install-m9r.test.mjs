import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(".");
const installer = resolve("scripts/install-m9r.ps1");
const engineDist = resolve("engine/dist");
const releasePackager = resolve("scripts/package-engine-release.ps1");
const engineBuilder = resolve("scripts/build-engine.mjs");
const updateSigner = resolve("scripts/sign-update-manifest.mjs");
const powershell = process.env.M9R_TEST_PWSH ?? "pwsh";
const canRunNativeInstaller = process.platform === "win32"
  && ["m9r-engine.exe", "m9r-native-input-host.exe", "m9r-web-broker.exe"].every((name) => existsSync(join(engineDist, name)))
  && existsSync(join(engineDist, "m9r-overlay.exe"))
  && existsSync(join(engineDist, "m9r-build-info.json"));
const skipNative = canRunNativeInstaller ? false : "Windows engine binaries are required (CI builds them first).";
const acceptedRuntimePath = resolve("release-assets/accepted-runtime.json");

test("update manifest signing requires the release key to match the shipped Ed25519 public key", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "m9r-update-signer-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const zip = join(directory, "m9r-engine-windows-x64.zip");
  const privateKeyFile = join(directory, "private.pem");
  const publicKeyFile = join(directory, "public.pem");
  const manifest = join(directory, "m9r-update-manifest.json");
  const signature = `${manifest}.sig`;
  const releaseKey = generateKeyPairSync("ed25519");
  const otherPublicKey = generateKeyPairSync("ed25519").publicKey;
  const publicPem = (key) => key.export({ type: "spki", format: "pem" });
  const privatePem = (key) => key.export({ type: "pkcs8", format: "pem" });
  const run = (...args) => spawnSync(process.execPath,
    [updateSigner, "--version", "1.2.3", "--zip", zip, "--key", privateKeyFile, ...args], { encoding: "utf8" });
  writeFileSync(zip, "offline artifact fixture");
  writeFileSync(privateKeyFile, privatePem(releaseKey.privateKey));
  writeFileSync(publicKeyFile, publicPem(otherPublicKey));
  const mismatch = run("--public-key", publicKeyFile);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /does not match the shipped update public key/i);
  assert.equal(existsSync(manifest), false);
  assert.equal(existsSync(signature), false);

  const unsupportedKey = generateKeyPairSync("ed448");
  writeFileSync(privateKeyFile, privatePem(unsupportedKey.privateKey));
  const unsupported = run();
  assert.equal(unsupported.status, 1);
  assert.match(unsupported.stderr, /private key must be Ed25519/i);
  assert.equal(existsSync(manifest), false);
  assert.equal(existsSync(signature), false);

  writeFileSync(privateKeyFile, privatePem(releaseKey.privateKey));
  writeFileSync(publicKeyFile, publicPem(releaseKey.publicKey));
  const matching = run("--public-key", publicKeyFile);
  assert.equal(matching.status, 0, matching.stderr);
  assert.equal(verify(null, readFileSync(manifest), releaseKey.publicKey,
    Buffer.from(readFileSync(signature, "utf8"), "base64")), true);
  assert.equal(run().status, 0);
});

let localRuntimeIsOwnerAccepted = false;
if (canRunNativeInstaller && existsSync(acceptedRuntimePath)) {
  try {
    const runtime = JSON.parse(readFileSync(join(engineDist, "m9r-build-info.json"), "utf8"));
    const accepted = JSON.parse(readFileSync(acceptedRuntimePath, "utf8"));
    const sortedArtifacts = (artifacts) => Object.entries(artifacts ?? {}).sort(([a], [b]) => a.localeCompare(b));
    localRuntimeIsOwnerAccepted = runtime.schemaVersion === 1 && runtime.buildId === accepted.buildId
      && JSON.stringify(sortedArtifacts(runtime.artifacts)) === JSON.stringify(sortedArtifacts(accepted.artifacts));
  } catch { /* malformed identity files are not valid end-to-end installer fixtures */ }
}
const skipAcceptedPackage = localRuntimeIsOwnerAccepted ? false
  : "The engine/dist fixture is not the owner-accepted runtime; stable installer tests require a promoted package identity.";

test("a package with a different build ID is rejected by the current accepted-runtime policy", () => {
  const directory = mkdtempSync(join(tmpdir(), "m9r-policy-authority-"));
  try {
    const source = readFileSync(installer, "utf8");
    const start = source.indexOf("function Assert-AcceptedRuntimePackage(");
    const end = source.indexOf("function Get-ManagedWebBrokerPaths", start);
    assert.ok(start >= 0 && end > start);
    writeFileSync(join(directory, "m9r-build-info.json"), JSON.stringify({ schemaVersion: 1, buildId: "b".repeat(64), artifacts: {} }));
    const script = join(directory, "check.ps1");
    writeFileSync(script, `$ErrorActionPreference = 'Stop'\n$AllowLocalCandidate = $false\nfunction Get-AcceptedRuntimeIdentity { return @{ schemaVersion=1; buildId=('a' * 64); artifacts=@{} } }\n${source.slice(start, end)}\ntry { Assert-AcceptedRuntimePackage $PSScriptRoot; throw 'SELF_AUTHORIZED' } catch { if ($_.Exception.Message -notlike '*package build ID is not the owner-accepted runtime*') { throw }; Write-Output 'REJECTED_BY_CURRENT_POLICY' }\n`);
    const result = runPowerShell(script);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /REJECTED_BY_CURRENT_POLICY/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

function runPowerShell(script, args = [], { input, env = process.env } = {}) {
  const result = spawnSync(powershell, ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", script, ...args], {
    cwd: root,
    encoding: "utf8",
    input,
    env,
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function runLocalChecksumVerification(zipPath, downloadRoot) {
  const source = readFileSync(installer, "utf8");
  const start = source.indexOf("function Get-VerifiedPackage(");
  const end = source.indexOf("\nfunction Expand-VerifiedPackage(", start);
  assert.ok(start >= 0 && end > start, "the installer must keep a separable package-verification function");
  const quote = (value) => value.replaceAll("'", "''");
  const script = join(downloadRoot, "verify-local-checksum.ps1");
  const harness = `$ErrorActionPreference = 'Stop'
$checksumName = 'm9r-engine-windows-x64.zip.sha256'
$policyName = 'm9r-accepted-runtime.json'
$repo = 'ayaanali-ai/M9R'
$Version = '0.0.1'
$AllowLocalCandidate = $false
function Get-ReleaseAssets([string]$RequestedVersion) {
  if ($RequestedVersion -ne '0.0.1') { throw "Unexpected package version: $RequestedVersion" }
  $base = 'https://github.com/ayaanali-ai/M9R/releases/download/m9r-engine-v0.0.1/'
  return @{
    Release = @{ tag_name = 'm9r-engine-v0.0.1' }
    Checksum = @{ browser_download_url = ($base + 'm9r-engine-windows-x64.zip.sha256') }
    Policy = @{ browser_download_url = ($base + 'm9r-accepted-runtime.json') }
  }
}
function Invoke-WebRequest([string]$Uri, [string]$OutFile, [hashtable]$Headers) {
  if ($Uri.EndsWith('.sha256')) { Set-Content -LiteralPath $OutFile -Value ('0' * 64 + '  m9r-engine-windows-x64.zip') -NoNewline }
  else { Set-Content -LiteralPath $OutFile -Value '{}' -NoNewline }
}
${source.slice(start, end)}
try { Get-VerifiedPackage '${quote(zipPath)}' '${quote(downloadRoot)}'; throw 'HASH_MISMATCH_NOT_REJECTED' }
catch { if ($_.Exception.Message -notlike '*SHA-256 does not match*') { throw }; Write-Output 'SHA_MISMATCH_REJECTED' }
`;
  writeFileSync(script, harness);
  return runPowerShell(script);
}

test("Get-VerifiedPackage rejects a wrong local SHA before trusting a package", { skip: process.platform !== "win32" }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), "m9r-local-checksum-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const zipPath = join(directory, "fixture.zip");
  writeFileSync(zipPath, "not a real archive; checksum validation happens first");
  const result = runLocalChecksumVerification(zipPath, directory);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /SHA_MISMATCH_REJECTED/);
});

function createPackage(directory) {
  // -Version became a mandatory parameter of the real packager after this test was
  // written; a non-interactive run with it omitted doesn't fail cleanly -- it blocks
  // on PowerShell's missing-mandatory-parameter prompt, so every CI release run has
  // been failing here (confirmed live: the m9r-engine-v0.1.3 release run never
  // reached "Publish GitHub release assets"). The test package's own version number
  // is never asserted on, so any placeholder semver satisfies the real script's check.
  const packaged = runPowerShell(releasePackager, [directory, "0.0.1"]);
  assert.equal(packaged.status, 0, packaged.stderr || packaged.stdout);
  const zipPath = join(directory, "m9r-engine-windows-x64.zip");
  assert.ok(existsSync(zipPath), "the accepted release packager must create the complete test package");
  return zipPath;
}

function makeProfile(parent) {
  const profile = join(parent, "profile");
  const m9rHome = join(parent, "m9r-data");
  const claude = join(parent, "claude-config");
  const codex = join(parent, "codex-home");
  mkdirSync(profile, { recursive: true });
  mkdirSync(claude, { recursive: true });
  mkdirSync(codex, { recursive: true });
  return {
    profile,
    m9rHome,
    claude,
    codex,
    env: {
      ...process.env,
      USERPROFILE: profile,
      HOME: profile,
      HOMEDRIVE: profile.slice(0, 2),
      HOMEPATH: profile.slice(2),
      M9R_HOME: m9rHome,
      CLAUDE_CONFIG_DIR: claude,
      CODEX_HOME: codex,
      M9R_NO_DAEMON: "1",
    },
  };
}

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function canonicalPath(path) {
  return realpathSync.native(path).replace(/^\\\\\?\\/, "").toLowerCase();
}

test("installer contains no Node/npm dependency and changes no saved PowerShell policy", () => {
  const source = readFileSync(installer, "utf8");
  assert.doesNotMatch(source, /(?:&\s*|Get-Command\s+)(?:npm|node)(?:\.exe)?\b/i);
  assert.doesNotMatch(source, /ExecutionPolicy\s+Bypass|Invoke-Expression|\biex\b/i);
  assert.match(source, /Get-FileHash[\s\S]*SHA256/);
  assert.match(source, /\$dryRunArgs\s*=\s*@\('setup',\s*'--dry-run',\s*'--yes'\)/);
  assert.match(source, /\$applyArgs\s*=\s*@\('setup',\s*'--yes'\)/);
  assert.match(source, /function Get-M9rHome/);
  assert.match(source, /Get-M9rHome/);
  assert.match(source, /\$AllowLocalCandidate[\s\S]*\$CandidateReceiptPath/);
  assert.match(source, /Never trust the policy copied beside an installer inside the ZIP/);
  assert.match(source, /external candidate receipt does not match the exact ZIP, source, runtime, or pill/);
  assert.doesNotMatch(source, /Join-Path \$PSScriptRoot 'm9r-accepted-runtime\.json'/,
    "a package must not use its own embedded runtime policy as its trust root");
  assert.match(source, /\[switch\]\$NoAutostart/);
  assert.match(source, /\[switch\]\$NoLaunch/);
  assert.match(source, /function Stop-InstalledM9rPill/);
  assert.match(source, /--m9r-update-shutdown/, "pill updates must use the app's single-instance shutdown handoff");
  assert.match(source, /WaitForExit\(15000\)/, "the installer must wait for the installed pill to exit before replacing its image");
  assert.match(source, /function Invoke-ManagedBrokerUpdate/);
  const suspendIndex = source.indexOf('$brokerTaskState = Suspend-ManagedBrokerAutoStart');
  const stopIndex = source.indexOf("$brokerStop = Invoke-ManagedBrokerUpdate $engine 'stop'");
  assert.ok(suspendIndex >= 0 && stopIndex > suspendIndex,
    "the managed broker autostart task must be suspended before the authenticated stop to prevent a respawn/relock race");
  assert.match(source, /Invoke-ManagedBrokerUpdate\s+\$engine\s+'stop'[\s\S]*Stop-InstalledM9rPill[\s\S]*& \$engine \@applyArgs/,
    "updates must authenticate and stop the owned broker before engine setup can replace its runtime image");
  assert.match(source, /Invoke-ManagedBrokerUpdate\s+\$installedEngine\s+'start'/,
    "updates must restart and verify the owned broker using the newly installed engine");
  const cliShutdownSource = readFileSync(resolve("scripts/m9r-cli.ts"), "utf8");
  assert.match(cliShutdownSource, /if \(image\.processes\.length > 0\) \{[\s\S]*stopExactManagedBrokerImage\(target\.brokerPath\)[\s\S]*afterExactStop/,
    "a drained-but-still-live broker must use the verified exact-image fallback before replacing locked runtime files");
  assert.match(source, /function Move-FileWithRetry\([\s\S]*Move-Item[\s\S]*Start-Sleep/,
    "the installer must retry the authenticated atomic replace after a transient Windows file-lock race");
  assert.match(source, /brokerNeedsResume[\s\S]*Invoke-ManagedBrokerUpdate \$brokerResumeEngine 'start'/,
    "a failed install must attempt to restore the previously managed broker");
  assert.match(source, /Start-Process -FilePath \$installedOverlay/);
  assert.match(source, /--autostart/);
  assert.match(source, /maintenanceExe uninstall/);
  const clickEntry = readFileSync(resolve("scripts/install-m9r.cmd"), "utf8");
  assert.match(clickEntry, /powershell\.exe/i);
  assert.match(clickEntry, /powershell\.exe[^\r\n]*-ExecutionPolicy\s+Bypass[^\r\n]*-File/i);
  assert.doesNotMatch(clickEntry, /Set-ExecutionPolicy/i);
});

test("source provenance ignores generated pill public assets but detects source", t=>{
  const cwd=mkdtempSync(join(tmpdir(),"m9r-build-scan-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=args=>{const r=spawnSync("git",args,{cwd,encoding:"utf8"});assert.equal(r.status,0,r.stderr);return r.stdout;};
  git(["init","--quiet"]);
  mkdirSync(join(cwd,"pill/public/voice"),{recursive:true});
  writeFileSync(join(cwd,".gitignore"),readFileSync(resolve(".gitignore")));
  writeFileSync(join(cwd,"pill/public/voice/model.bin"),"generated");
  writeFileSync(join(cwd,"pill/tracked.ts"),"");git(["add","pill/tracked.ts"]);
  writeFileSync(join(cwd,"pill/source.ts"),"source");
  const paths=git(JSON.parse(readFileSync(engineBuilder,"utf8").match(/runGitCleanCheck\((\["ls-files".*?\])\)/)[1]));
  assert.match(paths,/pill\/source.ts/);assert.doesNotMatch(paths,/pill\/public/);
});

test("standalone release packages runtime companions from the canonical engine distribution", () => {
  const packagerSource = readFileSync(releasePackager, "utf8");
  const installerSource = readFileSync(installer, "utf8");
  const builderSource = readFileSync(engineBuilder, "utf8");
  const workflowSource = readFileSync(resolve(".github/workflows/m9r-engine-release.yml"), "utf8");
  const cliSource = readFileSync(resolve("scripts/m9r-cli.ts"), "utf8");
  assert.match(builderSource, /const overlayExe = join\(root, "overlay", "src-tauri", "target", "release", "m9r-overlay\.exe"\)/,
    "the runtime builder must take the pill from the canonical overlay source build");
  const oldPillRemovalIndex = builderSource.indexOf("rmSync(overlayExe, { force: true })");
  const freshPillBuildIndex = builderSource.indexOf('spawnSync("npm", ["run", "build"]', oldPillRemovalIndex);
  assert.ok(oldPillRemovalIndex >= 0 && freshPillBuildIndex > oldPillRemovalIndex,
    "the builder must remove any previous pill and freshly build overlay source");
  assert.match(builderSource, /M9R_OVERLAY_EXE is not a supported build input/,
    "callers must not substitute an arbitrary pill executable");
  assert.match(builderSource, /m9r-web-broker\.cjs[\s\S]*m9r-web-broker\.exe/, "the build must turn the bundled broker into its own executable");
  assert.match(builderSource, /copyFileSync\(overlayExe, join\(out, "m9r-overlay\.exe"\)\)/, "the engine distribution must capture the freshly built pill");
  const manifestWriteIndex = builderSource.indexOf("writeRuntimeBuildManifest(out");
  const stagedVerifyIndex = builderSource.indexOf("verifyRuntimeBuildManifest(out, { exact: true })");
  const publishIndex = builderSource.indexOf("publishRuntimeBuild(out, output)");
  assert.ok(manifestWriteIndex >= 0 && stagedVerifyIndex > manifestWriteIndex && publishIndex > stagedVerifyIndex,
    "the complete artifact set must be hashed and verified before it is published");
  assert.match(builderSource, /rmSync\(buildRoot, \{ recursive: true, force: true \}\)/, "only the unique build staging directory may be removed after publication");
  assert.doesNotMatch(builderSource, /rmSync\(out,\s*\{\s*recursive:\s*true/, "the build must not delete its only staged runtime before verification");
  assert.match(builderSource, /publishRuntimeBuild\(out, output\)/, "the exact staged runtime replaces the dedicated engine/dist snapshot");
  assert.match(packagerSource, /m9r-web-broker\.exe/, "the release ZIP must contain the standalone broker");
  assert.match(packagerSource, /m9r-overlay\.exe/, "the release ZIP must contain the M9R desktop pill");
  assert.match(packagerSource, /m9r-build-info\.json/, "the release ZIP must contain the runtime artifact identity manifest");
  assert.match(packagerSource, /\$overlay\s*=\s*Join-Path\s+\$dist\s+'m9r-overlay\.exe'/, "the release ZIP must take the pill from the same engine distribution used by local setup");
  assert.doesNotMatch(packagerSource, /overlay\\src-tauri\\target\\release\\m9r-overlay\.exe/i, "release packaging must not bypass the canonical engine distribution");
  const engineBuildIndex = workflowSource.indexOf("npm run build:engine");
  assert.ok(engineBuildIndex >= 0 && !workflowSource.includes("npm --prefix overlay run build"),
    "the release workflow must use the standalone builder, which freshly compiles the pill from overlay source");
  assert.match(packagerSource, /m9r-accepted-runtime\.json/,
    "the release must publish an independent runtime policy asset for installer verification");
  assert.match(installerSource, /m9r-web-broker\.exe/, "the installer must require the broker from the verified package");
  assert.match(installerSource, /m9r-overlay\.exe/, "the installer must require the M9R desktop pill from the verified package");
  assert.match(installerSource, /m9r-build-info\.json/, "the installer must require the runtime artifact identity manifest");
  assert.match(installerSource, /Install-ManagedWebBroker/, "the installer must place the broker beside the installed engine");
  assert.match(installerSource, /claim an identical companion/, "the installer must claim the broker after the engine copies its companion files");
  assert.match(installerSource, /Remove-ManagedWebBroker/, "uninstall must remove only the unchanged installer-owned broker");
  assert.match(installerSource, /web-broker-install\.json/, "the broker ownership record must persist across installer runs");
  assert.doesNotMatch(installerSource, /& \$installedEngine web setup/, "the retired web/provider-hook setup must not be reachable from the installer");
  assert.match(installerSource, /Invoke-ManagedBrokerUpdate \$installedEngine 'start'/,
    "the broker-owned desktop runtime must be started beside the persistent engine");
  assert.match(cliSource, /args\[0\] === "broker-update"/, "the packaged engine must expose the installer's broker lifecycle command");
});

test("stable release workflow signs the update manifest and refuses to publish without the signing key", () => {
  const workflow = readFileSync(resolve(".github/workflows/m9r-engine-release.yml"), "utf8");
  const signingStart = workflow.indexOf("- name: Sign update manifest");
  const publishStart = workflow.indexOf("- name: Publish GitHub release assets");
  assert.ok(signingStart >= 0 && publishStart > signingStart,
    "release assets must be signed after packaging and before publication");
  const signingStep = workflow.slice(signingStart, publishStart);
  assert.match(signingStep, /M9R_UPDATE_SIGNING_PRIVATE_KEY_BASE64:\s*\$\{\{\s*secrets\.M9R_UPDATE_SIGNING_PRIVATE_KEY_BASE64\s*\}\}/,
    "the workflow must use the named Actions secret contract");
  assert.match(signingStep, /IsNullOrWhiteSpace\(\$env:M9R_UPDATE_SIGNING_PRIVATE_KEY_BASE64\)[\s\S]*?throw[\s\S]*?refusing to publish an unsigned update manifest/i,
    "missing signing material must fail the job before publication");
  assert.match(signingStep, /FromBase64String\(\$env:M9R_UPDATE_SIGNING_PRIVATE_KEY_BASE64\)/,
    "the secret must be decoded from base64 without exposing its value in a command argument");
  assert.match(signingStep, /WriteAllBytes\(\$keyPath,\s*\$keyBytes\)/,
    "the decoded PEM must be written only to the runner temporary directory");
  assert.match(signingStep, /M9R_RELEASE_VERSION:\s*\$\{\{\s*steps\.release\.outputs\.version\s*\}\}/);
  assert.match(signingStep, /node \.\/scripts\/sign-update-manifest\.mjs --version \$env:M9R_RELEASE_VERSION --zip [^\r\n]+ --key \$keyPath --public-key \.\/release-assets\/update-public-key\.pem/,
    "the existing signer must bind the stable tag version and packaged ZIP to the key file");
  assert.match(signingStep, /finally[\s\S]*?Remove-Item -LiteralPath \$keyPath -Force/,
    "the temporary private-key PEM must be removed even when signing fails");
  const publishStep = workflow.slice(publishStart);
  assert.match(publishStep, /m9r-update-manifest\.json/,
    "the signed update manifest must be published as a release asset");
  assert.match(publishStep, /m9r-update-manifest\.json\.sig/,
    "the detached signature must be published alongside the manifest");
});

test("runtime updates fail closed on a locked image and never create retired executable siblings", () => {
  const nativeSource = readFileSync(resolve("src/lib/native/native-commands.ts"), "utf8");
  assert.match(nativeSource, /function replaceRuntimeFile\([\s\S]*?renameSync\(staged, to\)/);
  assert.match(nativeSource, /locked runtime file at its stable path/);
  assert.doesNotMatch(nativeSource, /\.m9r-retired-/);
  assert.match(nativeSource, /installRuntimeTransaction\(plan\.targetDir, files, replaceRuntimeFile, removeTargets\)/);
  assert.match(nativeSource, /obsoleteOwnedRuntimeEntries/);
  const transactionSource = readFileSync(resolve("src/lib/native/runtime-install-transaction.ts"), "utf8");
  assert.match(transactionSource, /removeTargets: readonly string\[\] = \[\]/);
  assert.match(transactionSource, /DEFAULT_COMPLETED_TRANSACTION_RETENTION = 0/);
  assert.doesNotMatch(transactionSource, /M9R_PRESERVE_RUNTIME_EVIDENCE/);
});

test("standalone installer includes the separately managed broker in its complete runtime transaction", () => {
  const installerSource = readFileSync(resolve("scripts/install-m9r.ps1"), "utf8");
  assert.equal((installerSource.match(/\$env:M9R_INCLUDE_MANAGED_BROKER = '1'/g) ?? []).length, 2,
    "the broker must be part of both the reviewed dry-run plan and the applied package transaction");
  assert.match(installerSource, /Install-ManagedWebBroker \$packageBroker/,
    "the standalone broker ownership record is refreshed only after the runtime transaction");
});

test("release ZIP contains the built standalone broker", { skip: skipNative }, (t) => {
  const temp = mkdtempSync(join(tmpdir(), "m9r-release-package-test-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  // Exercise ZIP contents without requiring this checkout's development
  // runtime to have been promoted into the stable owner-accepted policy.
  const candidatePolicy = join(temp, "candidate-runtime.json");
  writeFileSync(candidatePolicy, readFileSync(join(engineDist, "m9r-build-info.json")));
  const packaged = runPowerShell(releasePackager, [temp, "0.0.1", "-RuntimeDirectory", engineDist,
    "-AcceptedRuntimePath", candidatePolicy, "-Candidate"]);
  assert.equal(packaged.status, 0, packaged.stderr || packaged.stdout);
  const zipPath = join(temp, "m9r-engine-windows-x64.zip");
  const inspect = [
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `$zip = [IO.Compression.ZipFile]::OpenRead('${zipPath.replaceAll("'", "''")}')`,
    "try { $zip.Entries | ForEach-Object { $_.FullName } } finally { $zip.Dispose() }",
  ].join("\n");
  const listed = spawnSync(powershell, ["-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(inspect, "utf16le").toString("base64")], { encoding: "utf8", timeout: 180_000 });
  if (listed.error) throw listed.error;
  assert.equal(listed.status, 0, listed.stderr || listed.stdout);
  assert.match(listed.stdout, /^m9r-web-broker\.exe\s*$/m);
  assert.match(listed.stdout, /^m9r-overlay\.exe\s*$/m);
  assert.match(listed.stdout, /^m9r-build-info\.json\s*$/m);
  assert.doesNotMatch(listed.stdout, /(?:^|\\)m9r-hook\.exe\s*$/m, "the retired provider hook must not ship");
  assert.doesNotMatch(listed.stdout, /^extension\\/m, "the retired browser-extension transport must not ship");
});

test("standalone package consent, setup, integrity, and uninstall paths", { skip: skipAcceptedPackage }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "m9r-real-installer-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const zipPath = createPackage(temp);

  await t.test("default consent preview includes sign-in startup and decline writes nothing", () => {
    const profile = makeProfile(join(temp, "startup-preview-case"));
    const result = runPowerShell(installer, ["-PackagePath", zipPath], { input: "n\n", env: profile.env });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /M9R will start automatically when you sign in/i);
    assert.match(result.stdout, /Install M9R now\? \[y\/N\]/i);
    assert.equal(existsSync(profile.m9rHome), false, "declining must not create the configured M9R_HOME");
    assert.equal(listFiles(profile.claude).length, 0);
    assert.equal(listFiles(profile.codex).length, 0);
  });

  await t.test("NoAutostart consent preview omits sign-in startup", () => {
    const profile = makeProfile(join(temp, "no-startup-preview-case"));
    const result = runPowerShell(installer, ["-PackagePath", zipPath, "-NoAutostart"], { input: "n\n", env: profile.env });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.doesNotMatch(result.stdout, /start the desktop pill when this Windows user signs in/i);
    assert.match(result.stdout, /M9R will not start automatically when you sign in/i);
    assert.equal(existsSync(profile.m9rHome), false, "declining must not create the configured M9R_HOME");
  });

  await t.test("one explicit approval installs the actual engine; uninstall works from a maintenance copy", async () => {
    const profile = makeProfile(join(temp, "install-case"));
    const originalFiles = new Map([
      [join(profile.claude, "settings.json"), '{"userSetting":true}\n'],
      [join(profile.claude, "CLAUDE.md"), "# User-authored Claude instructions\n"],
      [join(profile.codex, "config.toml"), "# User-authored Codex config\n"],
      [join(profile.codex, "AGENTS.md"), "# User-authored Codex instructions\n"],
    ]);
    for (const [path, contents] of originalFiles) writeFileSync(path, contents);
    const installed = runPowerShell(installer, ["-PackagePath", zipPath, "-NoAutostart", "-NoLaunch"], { input: "y\n", env: profile.env });
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    assert.match(installed.stdout, /M9R FIRST-RUN CONSENT/);
    assert.match(installed.stdout, /Exact setup plan from the engine/);
    assert.match(installed.stdout, /m9r-engine uninstall/);
    assert.ok(existsSync(join(profile.m9rHome, "bin", "m9r-engine.exe")));
    assert.equal(existsSync(join(profile.m9rHome, "bin", "m9r-hook.exe")), false, "the retired provider hook binary must never be installed");
    assert.ok(existsSync(join(profile.m9rHome, "bin", "m9r-native-input-host.exe")));
    assert.ok(existsSync(join(profile.m9rHome, "bin", "m9r-build-info.json")));
    const installedOverlay = join(profile.m9rHome, "bin", "m9r-overlay.exe");
    assert.ok(existsSync(installedOverlay));
    assert.deepEqual(readFileSync(installedOverlay), readFileSync(join(engineDist, "m9r-overlay.exe")));
    const installedBroker = join(profile.m9rHome, "bin", "m9r-web-broker.exe");
    assert.ok(existsSync(installedBroker));
    assert.deepEqual(readFileSync(installedBroker), readFileSync(join(engineDist, "m9r-web-broker.exe")));
    const brokerOwnershipPath = join(profile.m9rHome, "web-broker-install.json");
    const brokerOwnershipBytes = readFileSync(brokerOwnershipPath);
    assert.equal(brokerOwnershipBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false, "the broker ownership JSON must be UTF-8 without a BOM so Node can parse it");
    const brokerOwnership = JSON.parse(brokerOwnershipBytes.toString("utf8"));
    // Windows may spell the same file differently when it uses an 8.3 account alias.
    // Resolve both paths through the OS before comparing their identities.
    assert.equal(canonicalPath(brokerOwnership.path), canonicalPath(installedBroker));
    assert.equal(brokerOwnership.sha256, createHash("sha256").update(readFileSync(installedBroker)).digest("hex"));
    assert.ok(listFiles(profile.claude).some((file) => /settings\.json$/i.test(file)));
    assert.ok(listFiles(profile.codex).some((file) => /config\.toml$/i.test(file)));

    const uninstalled = runPowerShell(installer, ["-Uninstall"], { input: "y\n", env: profile.env });
    assert.equal(uninstalled.status, 0, uninstalled.stderr || uninstalled.stdout);
    assert.match(uninstalled.stdout, /M9R setup was removed/);
    assert.match(uninstalled.stdout, /M9R uninstall will:/);
    assert.equal(existsSync(join(profile.m9rHome, "bin", "m9r-engine.exe")), false);
    assert.equal(existsSync(join(profile.m9rHome, "bin", "m9r-hook.exe")), false);
    assert.equal(existsSync(join(profile.m9rHome, "bin", "m9r-native-input-host.exe")), false);
    assert.equal(existsSync(installedOverlay), false);
    assert.equal(existsSync(installedBroker), false);
    assert.equal(existsSync(brokerOwnershipPath), false);
    for (const [path, contents] of originalFiles) assert.equal(readFileSync(path, "utf8"), contents, `${path} must be restored exactly`);
  });

  await t.test("a broker replaced by engine setup can be refreshed from a verified package", () => {
    const profile = makeProfile(join(temp, "stale-broker-record-case"));
    const firstInstall = runPowerShell(installer, ["-PackagePath", zipPath, "-NoAutostart", "-NoLaunch"], { input: "y\n", env: profile.env });
    assert.equal(firstInstall.status, 0, firstInstall.stderr || firstInstall.stdout);
    const installedBroker = join(profile.m9rHome, "bin", "m9r-web-broker.exe");
    const runtimeManifest = JSON.parse(readFileSync(join(profile.m9rHome, "install-manifest.json"), "utf8"));
    assert.ok(runtimeManifest.runtimeFiles.some((path) => canonicalPath(path) === canonicalPath(installedBroker)));

    writeFileSync(installedBroker, Buffer.concat([readFileSync(installedBroker), Buffer.from("engine-updated-companion")]));
    const refreshed = runPowerShell(installer, ["-PackagePath", zipPath, "-NoAutostart", "-NoLaunch"], { input: "y\n", env: profile.env });
    assert.equal(refreshed.status, 0, refreshed.stderr || refreshed.stdout);
    assert.match(refreshed.stdout, /exact path is recorded by the M9R runtime manifest/i);
    assert.deepEqual(readFileSync(installedBroker), readFileSync(join(engineDist, "m9r-web-broker.exe")));
    const ownership = JSON.parse(readFileSync(join(profile.m9rHome, "web-broker-install.json"), "utf8"));
    assert.equal(ownership.sha256, createHash("sha256").update(readFileSync(installedBroker)).digest("hex"));
  });

  await t.test("uninstall preserves a web broker changed after installation", () => {
    const profile = makeProfile(join(temp, "modified-broker-case"));
    const installed = runPowerShell(installer, ["-PackagePath", zipPath, "-NoAutostart", "-NoLaunch"], { input: "y\n", env: profile.env });
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    const brokerPath = join(profile.m9rHome, "bin", "m9r-web-broker.exe");
    const ownershipPath = join(profile.m9rHome, "web-broker-install.json");
    writeFileSync(brokerPath, Buffer.concat([readFileSync(brokerPath), Buffer.from("user change")]));

    const uninstalled = runPowerShell(installer, ["-Uninstall"], { input: "y\n", env: profile.env });
    assert.equal(uninstalled.status, 0, uninstalled.stderr || uninstalled.stdout);
    assert.match(uninstalled.stderr + uninstalled.stdout, /Keeping the web broker because it changed outside M9R setup/);
    assert.ok(existsSync(brokerPath), "uninstall must keep a modified broker binary");
    assert.ok(existsSync(ownershipPath), "the ownership record must remain so the preserved file is explainable");
  });

  await t.test("declining first-run consent changes no agent configuration or install path", () => {
    const profile = makeProfile(join(temp, "decline-case"));
    const result = runPowerShell(installer, ["-PackagePath", zipPath], { input: "n\n", env: profile.env });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /M9R setup cancelled\. Nothing was installed\./);
    assert.equal(listFiles(profile.claude).length, 0);
    assert.equal(listFiles(profile.codex).length, 0);
    assert.equal(existsSync(profile.m9rHome), false);
  });

});

test("native receipt rejects changed pill sources, toolchain and tampered binaries", async t=>{
  const {componentReceipt}=await import("./component-receipt.mjs");
  const root=mkdtempSync(join(tmpdir(),"m9r-receipt-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=join(root,"overlay.exe");
  mkdirSync(join(root,"pill"));
  const source=join(root,"pill","main.ts");
  writeFileSync(source,"one");
  writeFileSync(file,"verified");
  mkdirSync(join(root,"overlay","src-tauri"),{recursive:true});
  const receipt=(version="1")=>componentReceipt(root,"overlay",["pill","overlay"],version);
  assert.equal(receipt().matches([file]),false);
  receipt().record([file]);
  mkdirSync(join(root,"overlay","src-tauri","gen"));
  writeFileSync(join(root,"overlay","src-tauri","gen","schema.json"),"generated");
  assert.ok(receipt().matches([file]));
  assert.equal(receipt("2").matches([file]),false);
  writeFileSync(source,"two");
  assert.equal(receipt().matches([file]),false);
  writeFileSync(source,"one");
  writeFileSync(file,"tampered");
  assert.equal(receipt().matches([file]),false);
});
