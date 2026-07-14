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
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import { run, type CliDeps } from "@/lib/oathlock-cli-core";
import { runResidentCycle, updateResidentProfileSequence, validateResidentProfile, type ResidentProfile } from "@/lib/oathlock-resident-core";
import { buildResidentServicePlan } from "@/lib/resident-service-plan";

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

async function runResidentCli(argv: string[]): Promise<number> {
  if (argv[0] !== "run" && argv[0] !== "configure" && argv[0] !== "service-plan") {
    process.stderr.write("Usage: oathlock resident configure --provider <codex|claude-code> --binding-id <id> --profile <name>\n       oathlock resident run [--config .oathlock/resident.local.json] [--profile name] [--once]\n       oathlock resident service-plan --profile <name>\n");
    return 1;
  }
  const valueFor = (name: string) => {
    const exact = argv.find((value) => value.startsWith(`${name}=`));
    if (exact) return exact.slice(name.length + 1);
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const configFile = valueFor("--config") ?? join(process.cwd(), ".oathlock", "resident.local.json");
  const profileName = valueFor("--profile");
  if (argv[0] === "service-plan") {
    if (!profileName) { process.stderr.write("resident service-plan: --profile is required.\n"); return 1; }
    try {
      const pollMs = Math.max(5_000, Math.min(60_000, Number(valueFor("--poll-ms") ?? 15_000)));
      process.stdout.write(JSON.stringify(buildResidentServicePlan({ profile: profileName, workingDirectory: process.cwd(), configFile, pollMs }), null, 2) + "\n");
      return 0;
    } catch (error) { process.stderr.write(`resident service-plan: ${error instanceof Error ? error.message : "invalid input"}.\n`); return 1; }
  }
  if (argv[0] === "configure") {
    const provider = valueFor("--provider");
    const repositoryBindingId = valueFor("--binding-id");
    const executionMode = valueFor("--mode") ?? "read_only";
    const capabilities = (valueFor("--capabilities") ?? "review").split(",").map((value) => value.trim()).filter(Boolean);
    if (!profileName || (provider !== "codex" && provider !== "claude-code") || !repositoryBindingId) {
      process.stderr.write("resident configure: --profile, --provider, and --binding-id are required.\n");
      return 1;
    }
    let local: Record<string, unknown>;
    try { local = JSON.parse(await readFile(join(process.cwd(), ".oathlock", "local.json"), "utf8")) as Record<string, unknown>; }
    catch { process.stderr.write("resident configure: no connected OathLock token found; run oathlock init as this provider first.\n"); return 1; }
    if (typeof local.token !== "string") { process.stderr.write("resident configure: connected token is invalid.\n"); return 1; }
    let existing: { profiles?: Array<Record<string, unknown>> } = {};
    try { existing = JSON.parse(await readFile(configFile, "utf8")) as { profiles?: Array<Record<string, unknown>> }; } catch { /* first profile */ }
    const profiles = (existing.profiles ?? []).filter((profile) => profile.name !== profileName);
    const candidate = {
      name: profileName,
      apiUrl: (process.env.OATHLOCK_API_URL ?? "https://oathlock.vercel.app").replace(/\/+$/, ""),
      token: local.token,
      provider,
      instanceKey: `${provider}-${randomUUID()}`,
      repositoryBindingId,
      repositoryRoot: process.cwd(),
      capabilities,
      executionMode,
      heartbeatSequence: 0,
    };
    const checkedProfile = validateResidentProfile(candidate);
    if (!checkedProfile.ok) { process.stderr.write(`resident configure: invalid profile (${checkedProfile.reason}).\n`); return 1; }
    profiles.push(candidate);
    await mkdir(join(process.cwd(), ".oathlock"), { recursive: true });
    await writeFile(configFile, JSON.stringify({ profiles }, null, 2) + "\n", "utf8");
    process.stdout.write(`Resident profile ${profileName} saved locally for ${provider}; no token was printed.\n`);
    return 0;
  }
  const once = argv.includes("--once");
  const pollMs = Math.max(5_000, Math.min(60_000, Number(valueFor("--poll-ms") ?? 15_000)));
  let raw: unknown;
  try { raw = JSON.parse(await readFile(configFile, "utf8")); }
  catch { process.stderr.write(`resident: could not read ${configFile}.\n`); return 1; }
  const config = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const profiles = Array.isArray(config.profiles) ? config.profiles : [config];
  const selected = profileName
    ? profiles.find((profile) => profile && typeof profile === "object" && (profile as Record<string, unknown>).name === profileName)
    : profiles[0];
  const selectedName = selected && typeof selected === "object" && typeof (selected as Record<string, unknown>).name === "string"
    ? (selected as Record<string, unknown>).name as string
    : null;
  if (!selectedName) { process.stderr.write("resident: selected profile has no name.\n"); return 1; }
  const checked = validateResidentProfile(selected);
  if (!checked.ok || !checked.profile) { process.stderr.write(`resident: invalid profile (${checked.reason}).\n`); return 1; }
  let profile: ResidentProfile = checked.profile;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.stdout.write(`Resident ${profile.instanceKey} ready for ${profile.provider} (${profile.executionMode}).\n`);
  try {
    do {
      const result = await runResidentCycle(profile, { signal: controller.signal });
      profile = { ...profile, heartbeatSequence: result.heartbeatSequence };
      raw = updateResidentProfileSequence(raw, selectedName, result.heartbeatSequence);
      await writeFile(configFile, JSON.stringify(raw, null, 2) + "\n", "utf8");
      if (result.claimed > 0) process.stdout.write(`Resident processed ${result.claimed} grant(s): ${result.returned} returned, ${result.failed} failed.\n`);
      if (once || controller.signal.aborted) break;
      await new Promise<void>((resolveSleep) => {
        const timer = setTimeout(resolveSleep, pollMs);
        controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolveSleep(); }, { once: true });
      });
    } while (!controller.signal.aborted);
    return 0;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

const argv = process.argv.slice(2);
const execution = argv[0] === "resident" ? runResidentCli(argv.slice(1)) : run(argv, deps);

execution
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    process.stderr.write(`oathlock: unexpected error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  });
