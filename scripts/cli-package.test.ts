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
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = process.cwd();
const distDir = resolve(repoRoot, "cli", "dist");

// Build once before the suite (mirrors prepack).
execFileSync("node", [resolve(repoRoot, "scripts", "build-cli.mjs")], { stdio: "pipe" });

const pkg = JSON.parse(readFileSync(resolve(repoRoot, "cli", "package.json"), "utf8"));

// Import the COMPILED core (not the TS source) to prove packing works.
const core = await import(pathToFileURL(resolve(distDir, "oathlock-cli-core.js")).href);

const EXTERNAL_CWD = "/external/workspace";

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
  assert.equal(pkg.name, "oathlock");
  assert.ok(typeof pkg.version === "string" && /^\d+\.\d+\.\d+/.test(pkg.version));
  assert.ok(pkg.description && pkg.description.length > 10);
  assert.equal(pkg.bin.oathlock, "dist/oathlock.js");
  assert.ok(pkg.license, "license placeholder required");
  assert.ok(pkg.repository, "repository required for publishing");
  assert.deepEqual(pkg.files, ["dist/", "README.md"]);
});

test("npm files allowlist cannot leak secrets or test artifacts", () => {
  const banned = [".env", ".oathlock", "local.json", "rules.json", "scripts", "src", "test"];
  for (const entry of pkg.files as string[]) {
    for (const b of banned) {
      assert.ok(!entry.includes(b), `files entry "${entry}" must not include ${b}`);
    }
  }
});

test("built entry has the correct shebang and a relative core import", () => {
  const entry = readFileSync(resolve(distDir, "oathlock.js"), "utf8");
  const builtCore = readFileSync(resolve(distDir, "oathlock-cli-core.js"), "utf8");
  assert.ok(entry.startsWith("#!/usr/bin/env node\n"), "missing shebang");
  assert.match(entry, /from "\.\/oathlock-cli-core\.js"/);
  assert.ok(!entry.includes("@/lib/"), "alias import must be rewritten");
  assert.ok(!builtCore.includes("@/lib/"), "compiled core must not retain repository-only aliases");
  assert.match(builtCore, /from "\.\/adapter-contract\.js"/);
  assert.ok(existsSync(resolve(distDir, "oathlock-cli-core.js")));
  assert.ok(existsSync(resolve(distDir, "adapter-contract.js")));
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
});

test("compiled CLI: submit-session still refuses without --approved", async () => {
  const { deps, err } = makeDeps({
    files: { [core.localPath(EXTERNAL_CWD)]: JSON.stringify({ token: "oak_x" }) },
  });
  const code = await core.run(["submit-session", "session.md"], deps);
  assert.equal(code, 1);
  assert.match(err.join("\n"), /Refusing to submit without explicit approval/);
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
  const localKey = core.localPath(EXTERNAL_CWD);
  const configKey = core.configPath(EXTERNAL_CWD);
  assert.ok(files.has(localKey), "local.json must be under external cwd");
  assert.ok(files.has(configKey), "config.json must be under external cwd");
  assert.ok(localKey.includes("external"), "path must be the external workspace");
  for (const key of files.keys()) {
    assert.ok(!key.includes("RunLeak"), `file written into repo cwd: ${key}`);
  }
  // Token saved to local.json; config carries no token.
  assert.equal(JSON.parse(files.get(localKey)!).token, TOKEN);
  assert.ok(!("token" in JSON.parse(files.get(configKey)!)));
});

test("compiled CLI: token masking never reveals the full token", () => {
  const masked = core.maskToken("oak_supersecretvalue1234");
  assert.equal(masked, "oak_…1234");
  assert.ok(!masked.includes("supersecret"));
});

// ---------------------------------------------------------------------------

function jsonResponse(status = 200, body: unknown = {}): FakeResponse {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: async () => text };
}
