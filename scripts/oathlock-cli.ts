/**
 * OathLock CLI v0 — entrypoint
 * ----------------------------------------------------------------------------
 * Thin wrapper that wires the testable core (src/lib/oathlock-cli-core.ts) to
 * real IO: global fetch, the filesystem, process env/cwd, stdout/stderr, and a
 * best-effort browser open. All command logic lives in the core so it can be
 * unit-tested without a network or repo writes.
 *
 * Run it via the package script:
 *   npm run oathlock -- doctor
 *   npm run oathlock -- init
 *   npm run oathlock -- disconnect
 *   npm run oathlock -- rules
 *   npm run oathlock -- submit-session oathlock-session.md --approved
 */

import { mkdir, readFile, writeFile, access, unlink } from "node:fs/promises";
import { spawn } from "node:child_process";
import { platform } from "node:os";

import { run, type CliDeps } from "@/lib/oathlock-cli-core";

/** Best-effort: open a URL in the default browser. Never throws to the caller. */
function openUrl(url: string): void {
  try {
    const cmd =
      platform() === "win32" ? "cmd" : platform() === "darwin" ? "open" : "xdg-open";
    const args = platform() === "win32" ? ["/c", "start", "", url] : [url];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* opening the browser is optional */
  }
}

const deps: CliDeps = {
  cwd: process.cwd(),
  env: process.env,
  fetch: globalThis.fetch,
  readFile: (p) => readFile(p, "utf8"),
  writeFile: (p, data) => writeFile(p, data, "utf8"),
  removeFile: (p) => unlink(p),
  mkdir: async (p) => {
    await mkdir(p, { recursive: true });
  },
  fileExists: async (p) => {
    try {
      await access(p);
      return true;
    } catch {
      return false;
    }
  },
  out: (line) => process.stdout.write(line + "\n"),
  err: (line) => process.stderr.write(line + "\n"),
  openUrl,
};

run(process.argv.slice(2), deps)
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    process.stderr.write(`oathlock: unexpected error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  });
