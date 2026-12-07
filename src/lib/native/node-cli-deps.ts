/**
 * A minimal, broker-safe `CliDeps` for calling `connectOneAgent` in-process (no subprocess, no
 * `m9r-cli` argv parsing). Deliberately NOT imported from `scripts/m9r-cli.ts`: that file dispatches
 * on `process.argv` and exits at module scope, so importing it from a long-running broker would run
 * the CLI against the broker's own argv. This mirrors the subset of `m9r-cli.ts`'s own `deps` object
 * that `connectOneAgent` actually needs; keep the two in sync if that object's shape changes.
 */
import { mkdir, readFile, writeFile, access, unlink, chmod } from "node:fs/promises";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { platform } from "node:os";
import type { CliDeps } from "@/lib/oathlock-cli-core";
import { agentCredentialRoot, migrateLegacyAgentCredentials, protectAgentCredentialFile } from "./agent-credential-store";

const execFileAsync = promisify(execFile);

/** Best-effort: open a URL in the default browser. Never throws to the caller. */
function openUrl(url: string): void {
  try {
    const cmd = platform() === "win32" ? "cmd" : platform() === "darwin" ? "open" : "xdg-open";
    const args = platform() === "win32" ? ["/c", "start", "", url] : [url];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* opening the browser is optional */
  }
}

async function probeVersion(binary: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(binary, ["--version"], { timeout: 3000, shell: true, windowsHide: true });
    return stdout;
  } catch {
    return null;
  }
}

export function createNodeCliDeps(cwd: string, env: Record<string, string | undefined>): CliDeps {
  return {
    cwd,
    env,
    credentialRoot: agentCredentialRoot(cwd, env),
    ensureCredentialStore: async (provider) => {
      const results = await migrateLegacyAgentCredentials(cwd, env, provider ? [provider] : undefined);
      const blocked = results.find((result) => result.action === "conflict" || result.action === "invalid");
      if (blocked) {
        throw new Error(`M9R refused to use the ${blocked.provider} credential: its legacy project file could not be migrated safely. Resolve the conflict and reconnect that provider.`);
      }
    },
    fetch: globalThis.fetch,
    readFile: (p) => readFile(p, "utf8"),
    writeFile: (p, data) => writeFile(p, data, "utf8"),
    writeSecretFile: async (p, data) => {
      await writeFile(p, data, { encoding: "utf8", mode: 0o600 });
      if (platform() !== "win32") await chmod(p, 0o600);
      else protectAgentCredentialFile(p);
    },
    removeFile: (p) => unlink(p),
    mkdir: async (p) => { await mkdir(p, { recursive: true }); },
    fileExists: async (p) => {
      try { await access(p); return true; } catch { return false; }
    },
    out: () => {},
    err: () => {},
    openUrl,
    probeVersion,
  };
}
