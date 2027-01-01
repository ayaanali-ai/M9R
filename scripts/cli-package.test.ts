/**
 * CLI distribution — packaging tests
 * ----------------------------------------------------------------------------
 * Verifies the packaged CLI is shippable: correct package/bin shape, a built
 * distributable that runs from an EXTERNAL workspace cwd with no repo-only TS
 * loader, local files created under that external cwd (not the repo), the
 * approval + token-masking guarantees survive compilation, and the npm `files`
 * allowlist can't leak secrets/test artifacts.
 *
 * It compiles the CLI first (the same step `npm pack`'s prepack runs), then
 * imports the COMPILED JS — proving runtime imports work after packing.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { dirname, resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const repoRoot = process.cwd();
const distDir = resolve(repoRoot, "cli", "dist");

// Build once before the suite (mirrors prepack).
execFileSync("node", [resolve(repoRoot, "scripts", "build-cli.mjs")], { stdio: "pipe" });

const pkg = JSON.parse(readFileSync(resolve(repoRoot, "cli", "package.json"), "utf8"));

// Import the COMPILED core (not the TS source) to prove packing works.
const core = await import(pathToFileURL(resolve(distDir, "oathlock-cli-core.js")).href);

const EXTERNAL_CWD = "/external/workspace";

async function findFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    throw new Error("Could not reserve an ephemeral loopback port for the packaged CLI test.");
  }
  const port = address.port;
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return port;
}

async function removeTempWorkspace(workspace: string): Promise<void> {
  // The runtime deliberately detaches its watchdog so it can survive a
  // parent-shell teardown in production. In this isolated test workspace,
  // stop that known test-owned watchdog before removing the cwd; otherwise
  // Windows keeps the directory open and reports EPERM even though the main
  // child has exited.
  if (process.platform === "win32") {
    try {
      const lockPath = resolve(workspace, ".m9r", "watchdog.lock");
      const lock = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown };
      if (typeof lock.pid === "number" && Number.isInteger(lock.pid) && lock.pid > 0) {
        execFileSync("taskkill", ["/PID", String(lock.pid), "/T", "/F"], { stdio: "ignore" });
      }
    } catch {
      // No watchdog, or it already exited; normal cleanup below still applies.
    }
  }
  let lastError: unknown;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      rmSync(workspace, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
  if (existsSync(workspace) && lastError) throw lastError;
}

interface FakeResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}
function makeDeps(opts: { files?: Record<string, string>; router?: () => FakeResponse }) {
  const files = new Map<string, string>(Object.entries(opts.files ?? {}));
  const out: string[] = [];
  const err: string[] = [];
  const deps = {
    cwd: EXTERNAL_CWD,
    env: {},
    fetch: (async () => opts.router?.() ?? { ok: false, status: 500, text: async () => "{}" }) as unknown,
    readFile: async (p: string) => {
      if (files.has(p)) return files.get(p)!;
      throw new Error(`ENOENT ${p}`);
    },
    writeFile: async (p: string, data: string) => {
      files.set(p, data);
    },
    mkdir: async () => {},
    fileExists: async (p: string) => files.has(p),
    out: (l: string) => out.push(l),
    err: (l: string) => err.push(l),
    pollIntervalMs: 0,
    maxPolls: 2,
    sleep: async () => {},
  };
  return { deps, files, out, err };
}

// ---------------------------------------------------------------------------
// Package / bin shape
// ---------------------------------------------------------------------------

test("package.json has the publishable bin/metadata shape", () => {
  assert.equal(pkg.name, "m9r-cli");
  assert.ok(typeof pkg.version === "string" && /^\d+\.\d+\.\d+/.test(pkg.version));
  assert.ok(pkg.description && pkg.description.length > 10);
  assert.equal(pkg.bin["m9r-cli"], "dist/m9r.js");
  assert.equal(pkg.bin.m9r, "dist/m9r.js");
  assert.equal(pkg.bin.oathlock, "dist/oathlock.js");
  assert.ok(pkg.license, "license placeholder required");
  assert.ok(pkg.repository, "repository required for publishing");
  // The shipped CLI includes required third-party attribution and license
  // texts alongside the compiled product and README.
  assert.deepEqual(pkg.files, ["dist/", "README.md", "THIRD_PARTY_NOTICES.md", "licenses/"]);
  assert.ok(pkg.dependencies?.["node-pty"], "packaged terminal bridge requires node-pty");
  assert.ok(pkg.dependencies?.ws, "packaged terminal bridge requires ws");
});

test("npm files allowlist cannot leak secrets or test artifacts", () => {
  const banned = [".env", ".m9r", "local.json", "rules.json", "scripts", "src", "test"];
  for (const entry of pkg.files as string[]) {
    for (const b of banned) {
      assert.ok(!entry.includes(b), `files entry "${entry}" must not include ${b}`);
    }
  }
});

test("built entry has the correct shebang and a relative core import", () => {
  const entry = readFileSync(resolve(distDir, "m9r.js"), "utf8");
  const compatibilityEntry = readFileSync(resolve(distDir, "oathlock.js"), "utf8");
  const builtCore = readFileSync(resolve(distDir, "oathlock-cli-core.js"), "utf8");
  const memoryExportCore = readFileSync(resolve(distDir, "memory-export-core.js"), "utf8");
  assert.ok(entry.startsWith("#!/usr/bin/env node\n"), "missing shebang");
  assert.match(entry, /from "\.\/oathlock-cli-core\.js"/);
  assert.ok(!entry.includes("@/lib/"), "alias import must be rewritten");
  assert.ok(!builtCore.includes("@/lib/"), "compiled core must not retain repository-only aliases");
  assert.ok(!memoryExportCore.includes("@/lib/"), "compiled memory exporter must not retain repository-only aliases");
  assert.match(builtCore, /from "\.\/adapter-contract\.js"/);
  assert.ok(existsSync(resolve(distDir, "oathlock-cli-core.js")));
  assert.equal(compatibilityEntry, entry, "legacy oathlock entry must remain the same compiled CLI");
  assert.ok(existsSync(resolve(distDir, "adapter-contract.js")));
  assert.ok(existsSync(resolve(distDir, "broker-update-record.js")), "the CLI broker updater must ship its BOM-compatible ownership-record parser");
  assert.ok(existsSync(resolve(distDir, "broker-startup-core.js")), "the packaged CLI must include its bounded broker startup-health wait");
  assert.match(entry, /from "\.\/broker-startup-core\.js"/, "the broker updater must use the packaged startup-health wait");
  assert.ok(existsSync(resolve(distDir, "agent-task-routing.js")));
  assert.ok(existsSync(resolve(distDir, "stage-save-as.js")), "the compiled desktop stage must ship its shared Save As path resolver");
  assert.ok(existsSync(resolve(distDir, "opencode-capture-backfill-core.js")));
  assert.ok(!readFileSync(resolve(distDir, "resident-provider-adapters.js"), "utf8").includes("@/lib/"));
  assert.ok(!readFileSync(resolve(distDir, "oathlock-resident-core.js"), "utf8").includes("@/lib/"));
});

test("packaged broker updater parses both legacy BOM and BOM-free ownership records", async () => {
  const { parseBrokerUpdateRecord } = await import(pathToFileURL(resolve(distDir, "broker-update-record.js")).href);
  const expected = { version: 1, path: "C:/Users/test/.m9r/bin/m9r-web-broker.exe" };
  assert.deepEqual(parseBrokerUpdateRecord(Buffer.from(JSON.stringify(expected), "utf8"), "web broker install"), expected);
  assert.deepEqual(parseBrokerUpdateRecord(Buffer.from(`\uFEFF${JSON.stringify(expected)}`, "utf8"), "web broker install"), expected);
});

test("packaged broker loads the voice configuration dependency", async () => {
  const broker = await import(pathToFileURL(resolve(distDir, "web-broker-server.js")).href);
  assert.equal(typeof broker.startWebBroker, "function");
});

test("built MCP package includes native desktop broker and page-notes runtime dependencies", () => {
  for (const name of ["web-broker-client.js", "web-broker-core.js", "turn-scheduler-core.js", "web-broker-server.js", "web-ui-bridge.js", "web-powers-core.js", "page-notes-core.js", "page-notes-store.js"]) {
    assert.ok(existsSync(resolve(distDir, name)), `missing packaged MCP dependency ${name}`);
  }
  const mcpEntry = readFileSync(resolve(distDir, "m9r-mcp.js"), "utf8");
  const mcpServer = readFileSync(resolve(distDir, "mcp-server.js"), "utf8");
  assert.match(mcpEntry, /\.\/web-broker-client\.js/);
  assert.match(mcpServer, /registerComputerUseTools/);
  assert.doesNotMatch(mcpServer, /m9r_web_scroll/, "retired extension-backed web tools must not return to the packaged MCP server");
  assert.match(mcpServer, /\.\/page-notes-store\.js/);
});

test("built CLI ships the local terminal bridge and routes terminal bridge to it", () => {
  const entry = readFileSync(resolve(distDir, "m9r.js"), "utf8");
  const bridgeFiles = [
    "local-terminal-protocol.js",
    "local-terminal-bridge-core.js",
    "local-terminal-session-manager.js",
    "local-mission-bridge-runner.js",
    "workspace-turn-timing.js",
    "mission-participant-ids.js",
    "workspace-cursor.js",
    "chat-evidence-schema.js",
    "resident-supervisor.js",
    "resident-profile-source.js",
    "oathlock-terminal-bridge.js",
    "opencode-capture-backfill-core.js",
  ];

  assert.match(entry, /\.\/oathlock-terminal-bridge\.js/);
  assert.match(entry, /\.\/resident-supervisor\.js/);
  assert.match(entry, /startTerminalRuntime/);
  for (const file of bridgeFiles) {
    const built = readFileSync(resolve(distDir, file), "utf8");
    assert.ok(!built.includes("@/lib/"), `${file} must not retain repository-only aliases`);
    assert.ok(!built.includes("../../../src/"), `${file} must not retain repository-relative imports`);
  }
});

test("built standalone web setup includes its broker runtime resolver", () => {
  const entry = readFileSync(resolve(distDir, "m9r.js"), "utf8");
  assert.ok(existsSync(resolve(distDir, "web-broker-runtime.js")), "missing packaged standalone broker runtime resolver");
  assert.match(entry, /\.\/web-broker-runtime\.js/);
});

test("retired extension updater refuses without changing the existing installation", () => {
  // Keep the synthetic credential root outside the Git workspace and never
  // inspect or modify the owner's actual extension or broker state.
  const temporaryRoot = mkdtempSync(join(tmpdir(), "m9r-extension-retired-"));
  const home = join(temporaryRoot, "home");
  const localAppData = join(temporaryRoot, "local-app-data");
  const extensionPath = join(localAppData, "M9R", "extension");
  const m9rHome = join(home, ".m9r");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const put = (path: string, value: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };

  try {
    const sourceManifest = JSON.stringify({ manifest_version: 3, name: "retired M9R extension fixture" });
    put(join(extensionPath, "manifest.json"), sourceManifest);
    put(join(extensionPath, "src", "content.js"), "old managed content");
    put(join(extensionPath, "src", "edited.js"), "user edited after install");
    put(join(extensionPath, "src", "untracked.js"), "untracked user file");
    const brokerConfigPath = join(m9rHome, "web-broker.json");
    put(brokerConfigPath, "broker-config-must-remain-unchanged");

    const setupManifest = {
      version: 1,
      configs: [],
      extensionPath,
      extensionFiles: [
        { path: join(extensionPath, "manifest.json"), hash: hash(sourceManifest) },
        { path: join(extensionPath, "src", "content.js"), hash: hash("old managed content") },
        { path: join(extensionPath, "src", "edited.js"), hash: hash("before user edit") },
      ],
      extensionDirectories: [join(extensionPath, "src")],
      brokerConfigPath: join(m9rHome, "web-broker.json"),
      brokerConfigHash: "untouched-broker-config-marker",
      brokerTaskActionHash: "untouched-login-task-marker",
      identityBootstrap: "not-installed",
      browsers: ["chrome"],
    };
    put(join(m9rHome, "web-setup-manifest.json"), JSON.stringify(setupManifest, null, 2));
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      LOCALAPPDATA: localAppData,
      M9R_HOME: m9rHome,
    };
    const cli = resolve(distDir, "m9r.js");
    const setupManifestPath = join(m9rHome, "web-setup-manifest.json");
    const snapshotExtension = () => {
      const files: Array<[string, string]> = [];
      const visit = (directory: string, prefix = "") => {
        for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          const path = join(directory, entry.name);
          const relative = [prefix, entry.name].filter(Boolean).join("/");
          if (entry.isDirectory()) visit(path, relative);
          else files.push([relative, readFileSync(path, "utf8")]);
        }
      };
      visit(extensionPath);
      return files;
    };
    const extensionBefore = snapshotExtension();
    const setupManifestBefore = readFileSync(setupManifestPath, "utf8");
    const brokerConfigBefore = readFileSync(brokerConfigPath, "utf8");

    for (const flag of ["--dry-run", "--yes"]) {
      const result = spawnSync(process.execPath, [cli, "web", "update-extension", flag], {
        cwd: repoRoot,
        env,
        encoding: "utf8",
      });
      if (result.error) throw result.error;
      const stdout = result.stdout ?? "";
      const stderr = result.stderr ?? "";
      assert.equal(result.status, 2, stderr || stdout);
      assert.equal(stdout, "");
      assert.match(stderr, /legacy M9R browser-extension transport is retired/i);
      assert.deepEqual(snapshotExtension(), extensionBefore, flag + " must not change installed extension files");
      assert.equal(readFileSync(setupManifestPath, "utf8"), setupManifestBefore, flag + " must not change the setup ownership manifest");
      assert.equal(readFileSync(brokerConfigPath, "utf8"), brokerConfigBefore, flag + " must not change broker configuration");
    }
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("retired extension setup and compatibility alias refuse without creating M9R state", () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "m9r-extension-setup-retired-"));
  const home = join(temporaryRoot, "home");
  const m9rHome = join(temporaryRoot, "m9r-home");
  try {
    const cli = resolve(distDir, "m9r.js");
    for (const args of [["web", "setup", "--dry-run"], ["setup", "--web", "--dry-run"]]) {
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: repoRoot,
        env: { ...process.env, HOME: home, USERPROFILE: home, M9R_HOME: m9rHome },
        encoding: "utf8",
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 2, result.stderr || result.stdout);
      assert.equal(result.stdout, "");
      assert.match(result.stderr ?? "", /browser-extension and provider-hook setup is retired/i);
      assert.equal(existsSync(m9rHome), false, "retired setup must not create broker, extension, or provider state");
    }
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("legacy web uninstall removes only extension files matching their recorded hashes", { skip: process.platform !== "win32" }, () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "m9r-legacy-web-uninstall-"));
  const home = join(temporaryRoot, "home");
  const m9rHome = join(temporaryRoot, "m9r-home");
  const extensionPath = join(temporaryRoot, "legacy-extension");
  const ownedFile = join(extensionPath, "owned.js");
  const editedFile = join(extensionPath, "edited.js");
  const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
  const put = (path: string, value: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  try {
    put(ownedFile, "M9R-installed-content");
    put(editedFile, "owner-edited-content");
    put(join(m9rHome, "web-setup-manifest.json"), JSON.stringify({
      version: 1,
      configs: [],
      extensionPath,
      extensionFiles: [
        { path: ownedFile, hash: sha256("M9R-installed-content") },
        { path: editedFile, hash: sha256("pre-edit-content") },
      ],
      extensionDirectories: [extensionPath],
      brokerConfigPath: join(m9rHome, "web-broker.json"),
      brokerConfigHash: "no-owned-broker-config",
      identityBootstrap: "not-installed",
      browsers: ["chrome"],
    }, null, 2));

    const result = spawnSync(process.execPath, [resolve(distDir, "m9r.js"), "web", "uninstall", "--yes"], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        APPDATA: join(home, "AppData", "Roaming"),
        LOCALAPPDATA: join(home, "AppData", "Local"),
        CODEX_HOME: join(home, ".codex"),
        M9R_HOME: m9rHome,
      },
      encoding: "utf8",
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(existsSync(ownedFile), false, "an unchanged M9R-owned extension file should be removed");
    assert.equal(readFileSync(editedFile, "utf8"), "owner-edited-content", "a user-edited file must be preserved");
    assert.equal(existsSync(join(m9rHome, "web-setup-manifest.json")), false, "the completed legacy ownership record should be removed");
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("retired isolated-browser CLI refuses without opening a profile", () => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "m9r-isolated-browser-retired-"));
  const home = join(temporaryRoot, "home");
  const m9rHome = join(home, ".m9r");
  try {
    const cli = resolve(distDir, "m9r.js");
    for (const action of ["setup", "start"]) {
      const result = spawnSync(process.execPath, [cli, "web", "chrome", action], {
        cwd: repoRoot,
        env: { ...process.env, HOME: home, USERPROFILE: home, M9R_HOME: m9rHome },
        encoding: "utf8",
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 2, result.stderr || result.stdout);
      assert.equal(result.stdout, "");
      assert.match(result.stderr ?? "", /dedicated isolated M9R Chrome profile is retired/i);
      assert.equal(existsSync(m9rHome), false, `${action} must not create an isolated profile or M9R state`);
    }
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("built mission bridge runtime has no unresolved monorepo source imports", () => {
  const bridgeRuntime = readFileSync(resolve(distDir, "bridge-runtime.js"), "utf8");
  assert.doesNotMatch(bridgeRuntime, /\.\.\/\.\.\/\.\.\/src\/lib\//);
  assert.match(bridgeRuntime, /from "\.\/workspace-result-idempotency\.js"/);
  assert.ok(existsSync(resolve(distDir, "workspace-result-idempotency.js")));
});

test("packed CLI entry boots the terminal runtime without printing a pairing secret", { timeout: 20_000 }, async () => {
  const port = await findFreePort();
  const temporaryRoot = mkdtempSync(join(tmpdir(), "oathlock-cli-terminal-bridge-"));
  const workspace = join(temporaryRoot, "workspace");
  const m9rHome = join(temporaryRoot, "m9r-home");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(m9rHome, { recursive: true });
  const child = spawn(process.execPath, [resolve(distDir, "m9r.js"), "terminal", "bridge"], {
    cwd: workspace,
    env: { ...process.env, HOME: workspace, USERPROFILE: workspace, M9R_HOME: m9rHome, M9R_TEST_DISABLE_WATCHDOG: "1", OATHLOCK_BRIDGE_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });

  try {
    const output = await new Promise<string>((resolveOutput, reject) => {
      let stdout = "";
      const timer = setTimeout(() => reject(new Error(`Packaged bridge did not start: ${stderr}`)), 10_000);
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes(`Endpoint: ws://127.0.0.1:${port}/terminal`)) {
          clearTimeout(timer);
          resolveOutput(stdout);
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Packaged bridge exited early with ${code}: ${stderr}`));
      });
    });
    assert.match(output, /M9R local runtime is running/);
    assert.doesNotMatch(output, /Pairing token:/);
  } finally {
    child.kill();
    await new Promise<void>((resolveExit) => {
      if (child.exitCode !== null) resolveExit();
      else child.once("exit", () => resolveExit());
    });
    await removeTempWorkspace(workspace);
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("packed CLI runtime uses the compiled mission runner for connected providers", { timeout: 20_000 }, async () => {
  const port = 43_121;
  const temporaryRoot = mkdtempSync(join(tmpdir(), "oathlock-cli-runtime-"));
  const workspace = join(temporaryRoot, "workspace");
  const m9rHome = join(temporaryRoot, "m9r-home");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(m9rHome, { recursive: true });
  const localTokenPath = resolve(workspace, ".m9r", "agents", "codex", "local.json");
  mkdirSync(dirname(localTokenPath), { recursive: true });
  // The token only exercises provider discovery. ACP is disabled for this
  // fixture, so the child exits before making any network or provider call.
  writeFileSync(localTokenPath, JSON.stringify({ token: "oak_test_fixture_token" }), "utf8");

  const child = spawn(process.execPath, [resolve(distDir, "m9r.js"), "terminal", "runtime"], {
    cwd: workspace,
    // Keep the packaged-runtime test isolated from the developer's real
    // machine credentials and native-event store. The runtime starts its
    // metadata sync from the OS home directory, independently of cwd.
    // Do not let startup recovery discover or launch the developer's globally
    // installed provider CLIs while this packaging test is running.
    env: { ...process.env, HOME: workspace, USERPROFILE: workspace, M9R_HOME: m9rHome, PATH: workspace, ACP_BRIDGE_ENABLED: "false", M9R_TEST_DISABLE_WATCHDOG: "1", OATHLOCK_BRIDGE_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk); });
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });

  try {
    await new Promise<void>((resolveOutput, reject) => {
      const timer = setTimeout(() => reject(new Error(`Packaged runtime did not start: ${stderr}`)), 10_000);
      const onData = () => {
        if (!stdout.includes(`Endpoint: ws://127.0.0.1:${port}/terminal`)) return;
        clearTimeout(timer);
        child.stdout.off("data", onData);
        // Give the asynchronous provider-child launch a moment to surface a
        // bad compiled entry before the assertions below run.
        setTimeout(resolveOutput, 250);
      };
      child.stdout.on("data", onData);
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Packaged runtime exited early with ${code}: ${stderr}`));
      });
    });
    assert.match(stdout, /M9R local runtime is running/);
    assert.doesNotMatch(`${stdout}\n${stderr}`, /Cannot find module ['"]tsx\/cli/);
    assert.doesNotMatch(`${stdout}\n${stderr}`, /ERR_MODULE_NOT_FOUND|Cannot find module/);
  } finally {
    // The connected runtime may start helper processes. Kill this test-owned
    // process tree before deleting its cwd; killing only the Node parent can
    // leave a child holding the temporary workspace open on Windows.
    if (process.platform === "win32" && child.pid !== undefined) {
      try {
        execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        // The process may already have exited; removeTempWorkspace handles its watchdog too.
      }
    }
    if (child.exitCode === null) {
      child.kill();
      await new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
    }
    await removeTempWorkspace(workspace);
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("packed CLI local-only runtime starts without a hosted token or mission bridge", { timeout: 20_000 }, async () => {
  const port = 43_122;
  const workspace = mkdtempSync(resolve(tmpdir(), "m9r-cli-local-only-"));
  const child = spawn(process.execPath, [resolve(distDir, "m9r.js"), "terminal", "runtime", "--local-only"], {
    cwd: workspace,
    env: { ...process.env, OATHLOCK_BRIDGE_PORT: String(port), M9R_TEST_DISABLE_WATCHDOG: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk); });
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });

  try {
    await new Promise<void>((resolveOutput, reject) => {
      const timer = setTimeout(() => reject(new Error(`Packaged local-only runtime did not start: ${stderr}`)), 10_000);
      const onData = () => {
        if (!stdout.includes(`Endpoint: ws://127.0.0.1:${port}/terminal`)) return;
        clearTimeout(timer);
        child.stdout.off("data", onData);
        setTimeout(resolveOutput, 250);
      };
      child.stdout.on("data", onData);
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Packaged local-only runtime exited early with ${code}: ${stderr}`));
      });
    });
    assert.match(stdout, /M9R local-only runtime/);
    assert.doesNotMatch(`${stdout}\n${stderr}`, /Mission ACP Bridge|fetch failed|ERR_MODULE_NOT_FOUND/);
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
    }
    await removeTempWorkspace(workspace);
  }
});

// ---------------------------------------------------------------------------
// Compiled runtime behavior from an external cwd
// ---------------------------------------------------------------------------

test("compiled CLI: doctor fails cleanly without a token (external cwd)", async () => {
  const { deps, out } = makeDeps({});
  const code = await core.run(["doctor"], deps);
  assert.equal(code, 1);
  assert.match(out.join("\n"), /\[FAIL\] token present/);
});

test("compiled CLI help does not carry a hardcoded version label that can drift from npm", async () => {
  const { deps, out } = makeDeps({});
  const code = await core.run([], deps);
  assert.equal(code, 1);
  assert.doesNotMatch(out.join("\n"), /\(v0\)/);
  assert.match(out.join("\n"), /m9r-cli terminal runtime/);
});

test("compiled CLI: submit-session without --approved announces the UNREVIEWED path", async () => {
  // No session file exists in this fixture, so the command still fails at the
  // file read — but the honest UNREVIEWED disclosure must come first, and the
  // old hard refusal must be gone.
  const { deps, out, err } = makeDeps({
    files: { [core.localPath(EXTERNAL_CWD)]: JSON.stringify({ token: "oak_x" }) },
  });
  const code = await core.run(["submit-session", "session.md"], deps);
  assert.equal(code, 1);
  assert.match(out.join("\n"), /UNREVIEWED/);
  assert.doesNotMatch(err.join("\n"), /Refusing to submit without explicit approval/);
});

test("compiled CLI: init writes local files under the EXTERNAL cwd, not the repo", async () => {
  const TOKEN = "oak_packaged_TOKEN_wxyz";
  const { deps, files } = makeDeps({
    router: () => {
      // First call = register, second = claim-status (approved).
      return jsonResponse();
    },
  });
  // Route by URL: register vs claim-status.
  let calls = 0;
  deps.fetch = (async (url: string) => {
    calls++;
    if (String(url).includes("/api/agent/register")) {
      return jsonResponse(201, {
        claim_url: "https://oathlock.vercel.app/claim/c1",
        claim_id: "c1",
        setup_code: "setup_secret",
        expires_at: "2030-01-01T00:00:00Z",
      });
    }
    return jsonResponse(200, { status: "approved", token: TOKEN, scopes: ["rules:read"] });
  }) as unknown as typeof deps.fetch;

  const code = await core.run(["init", "--agent-kind", "codex"], deps);
  assert.equal(code, 0);
  assert.ok(calls >= 2);

  // Files must live under the external cwd, and never under the repo root.
  const localKey = core.agentLocalPath(EXTERNAL_CWD, "codex");
  const configKey = core.agentConfigPath(EXTERNAL_CWD, "codex");
  assert.ok(files.has(localKey), "Codex local.json must be under its external-cwd agent profile");
  assert.ok(files.has(configKey), "Codex config.json must be under its external-cwd agent profile");
  assert.ok(localKey.includes("external"), "path must be the external workspace");
  for (const key of files.keys()) {
    assert.ok(!key.includes("RunLeak"), `file written into repo cwd: ${key}`);
  }
  // Token saved to local.json; config carries no token.
  assert.equal(JSON.parse(files.get(localKey)!).token, TOKEN);
  assert.ok(!("token" in JSON.parse(files.get(configKey)!)));
});

test("compiled CLI: connect --agents runs through the real packaged agent-detection-core module, not a stub", async () => {
  const { deps, files } = makeDeps({});
  deps.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("/api/agent/register-batch")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { agents?: Array<{ agent_kind?: string }> };
      return jsonResponse(201, {
        batch_id: "batch-packaged",
        batch_url: "https://oathlock.vercel.app/claim/batch/batch-packaged",
        claims: (body.agents ?? []).map((agent) => ({
          agent_kind: agent.agent_kind,
          claim_id: `claim-${agent.agent_kind}`,
          setup_code: `setup-${agent.agent_kind}`,
          expires_at: "2030-01-01T00:00:00Z",
        })),
      });
    }
    const claimId = new URL(String(url)).searchParams.get("claim_id") ?? "";
    return jsonResponse(200, { status: "approved", token: `token-${claimId}`, scopes: ["rules:read"] });
  }) as unknown as typeof deps.fetch;

  const code = await core.run(["connect", "--agents", "claude-code,opencode"], deps);
  assert.equal(code, 0, "the packaged agent-detection-core.js import must actually resolve");
  assert.ok(files.has(core.agentLocalPath(EXTERNAL_CWD, "claude-code")));
  assert.ok(files.has(core.agentLocalPath(EXTERNAL_CWD, "opencode")));
});

test("compiled CLI: connect installs cross-agent memory capture through the real packaged cross-agent-capture-setup-core module", async () => {
  const { deps, files } = makeDeps({});
  deps.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("/api/agent/register-batch")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { agents?: Array<{ agent_kind?: string }> };
      return jsonResponse(201, {
        batch_id: "batch-capture",
        batch_url: "https://oathlock.vercel.app/claim/batch/batch-capture",
        claims: (body.agents ?? []).map((agent) => ({
          agent_kind: agent.agent_kind,
          claim_id: `claim-${agent.agent_kind}`,
          setup_code: `setup-${agent.agent_kind}`,
          expires_at: "2030-01-01T00:00:00Z",
        })),
      });
    }
    const claimId = new URL(String(url)).searchParams.get("claim_id") ?? "";
    return jsonResponse(200, { status: "approved", token: `token-${claimId}`, scopes: ["rules:read"] });
  }) as unknown as typeof deps.fetch;

  const code = await core.run(["connect", "--agents", "claude-code,codex,opencode", "--memory-capture"], deps);
  assert.equal(code, 0, "the packaged cross-agent-capture-setup-core.js import must actually resolve");
  assert.ok(files.has(join(EXTERNAL_CWD, ".m9r", "bin", "m9r-capture.mjs")));
  assert.ok(files.has(join(EXTERNAL_CWD, ".claude", "settings.local.json")));
  assert.ok(files.has(join(EXTERNAL_CWD, ".codex", "hooks.json")));
  assert.ok(files.has(join(EXTERNAL_CWD, ".opencode", "plugins", "m9r-memory.js")));
});

test("compiled CLI: token masking never reveals the full token", () => {
  const masked = core.maskToken("oak_supersecretvalue1234");
  assert.equal(masked, "m9r_…1234");
  assert.ok(!masked.includes("supersecret"));
});

// ---------------------------------------------------------------------------

function jsonResponse(status = 200, body: unknown = {}): FakeResponse {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: async () => text };
}
