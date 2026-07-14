/**
 * OathLock CLI v0 — testable core
 * ----------------------------------------------------------------------------
 * A small, repo-local CLI that lets a developer or coding agent:
 *   - `oathlock init`                       connect a workspace (human-approved)
 *   - `oathlock disconnect`                 revoke connection + clear local volatile files
 *   - `oathlock rules`                      fetch active workspace rules
 *   - `oathlock inbox`                      pull dashboard instructions
 *   - `oathlock submit-session <f> --approved`  submit an approved/redacted session
 *   - `oathlock doctor`                     check local setup + API reachability
 *
 * It is a thin client over the EXISTING Agent Join API. It does not change API
 * behavior, schema, or the human-approval contract. All IO (network, fs, env,
 * stdout) is injected via `CliDeps` so the command logic is unit-testable with
 * no real network and no writes outside a temp dir.
 *
 * Secrets discipline:
 *  - The scoped token is written ONCE to `.oathlock/local.json` (gitignored).
 *  - The full token is never printed after saving — only a masked preview.
 *  - Any token value is redacted from error output before it is shown.
 */

import { join, extname, basename, dirname } from "node:path";
import {
  AGENT_KIND_LABEL,
  applyWorkflowBlock,
  bootstrapTargetFor,
  inspectWorkflowBlock,
  removeWorkflowBlock,
} from "@/lib/oathlock-bootstrap-core";
import { negotiateAdapterActions, type AdapterAction } from "@/lib/adapter-contract";

/** Actions this CLI currently implements. Heartbeat is intentionally excluded — this CLI never calls it. */
const CLI_IMPLEMENTED_ACTIONS = ["heartbeat", "rules_read", "inbox_read", "assignment_lifecycle", "run_lifecycle", "work_signal_emit", "work_signal_replay", "work_signal_ack", "evidence_submit", "token_rotation"];

export const DEFAULT_API_URL = "https://oathlock.vercel.app";
export const OATHLOCK_DIR = ".oathlock";

/** Non-secret defaults used when registering a workspace connection. */
const DEFAULT_RULE_TARGETS = ["CLAUDE.md", "AGENTS.md", ".cursor/rules"];
const DEFAULT_CAPABILITIES = ["rules:read", "session:submit", "instructions:read"];
export const SUPPORTED_AGENT_KINDS = ["codex", "claude-code", "cursor", "opencode", "other"] as const;
export type SupportedAgentKind = (typeof SUPPORTED_AGENT_KINDS)[number];

// ---------------------------------------------------------------------------
// Injected dependencies
// ---------------------------------------------------------------------------

export interface CliDeps {
  cwd: string;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  readFile(path: string): Promise<string>;
  writeFile(path: string, data: string): Promise<void>;
  removeFile?(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  fileExists(path: string): Promise<boolean>;
  out(line: string): void;
  err(line: string): void;
  /** Best-effort browser open (no-op in tests). */
  openUrl?(url: string): void | Promise<void>;
  /** Test knobs for the init poll loop. */
  pollIntervalMs?: number;
  maxPolls?: number;
  sleep?(ms: number): Promise<void>;
}

// ---------------------------------------------------------------------------
// Small helpers (pure)
// ---------------------------------------------------------------------------

/** Resolve the API base URL: OATHLOCK_API_URL overrides the public default. */
export function apiBase(env: Record<string, string | undefined>): string {
  const raw = (env.OATHLOCK_API_URL || "").trim();
  return (raw || DEFAULT_API_URL).replace(/\/+$/, "");
}

export function localPath(cwd: string): string {
  return join(cwd, OATHLOCK_DIR, "local.json");
}
export function configPath(cwd: string): string {
  return join(cwd, OATHLOCK_DIR, "config.json");
}
export function rulesPath(cwd: string): string {
  return join(cwd, OATHLOCK_DIR, "rules.json");
}
export function runPath(cwd: string): string {
  return join(cwd, OATHLOCK_DIR, "run.json");
}
export function adapterPath(cwd: string): string {
  return join(cwd, OATHLOCK_DIR, "adapter.json");
}

/** Map a session file extension to the API's session_format value. */
export function inferSessionFormat(filename: string): string {
  switch (extname(filename).toLowerCase()) {
    case ".md":
      return "markdown_export";
    case ".json":
      return "json";
    case ".jsonl":
      return "jsonl";
    case ".txt":
    case ".log":
      return "text_log";
    default:
      return "text_log";
  }
}

/** A non-reversible preview of a token, e.g. `oak_…a1b2`. Never the full value. */
export function maskToken(token: string | undefined | null): string {
  if (!token) return "(none)";
  const tail = token.slice(-4);
  return `oak_…${tail}`;
}

/** Remove any occurrence of the live token from text shown to the user. */
export function redactToken(text: string, token: string | undefined | null): string {
  if (!token) return text;
  return text.split(token).join("oak_***REDACTED***");
}

export function resolveAgentKind(
  explicit: string | undefined,
  env: Record<string, string | undefined>,
): { kind?: SupportedAgentKind; error?: string } {
  const detected = env.CODEX_HOME || env.CODEX_THREAD_ID ? "codex" : env.CLAUDE_CODE || env.CLAUDECODE ? "claude-code" : env.CURSOR_AGENT ? "cursor" : env.OPENCODE ? "opencode" : undefined;
  const value = (explicit ?? env.OATHLOCK_AGENT_KIND ?? detected)?.trim().toLowerCase();
  if (!value) return { error: "Could not determine agent kind. Re-run with --agent-kind codex, claude-code, cursor, opencode, or other." };
  if (!(SUPPORTED_AGENT_KINDS as readonly string[]).includes(value)) return { error: `agent kind must be one of: ${SUPPORTED_AGENT_KINDS.join(", ")}.` };
  return { kind: value as SupportedAgentKind };
}

function redactCliText(text: string, token: string | undefined | null): string {
  return redactToken(text, token)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{6,}|oak_[A-Za-z0-9_-]{6,}|ghp_[A-Za-z0-9_-]{6,}|github_pat_[A-Za-z0-9_-]{6,})\b/g, "[redacted]")
    .replace(/\b(api[_-]?key|authorization|credential|password|secret|token)\s*[:=]\s*("[^"]+"|'[^']+'|[^\s,;]+)/gi, "$1=[redacted]");
}

function safeCliLine(value: unknown, token: string | undefined | null, maxLength = 1000): string {
  if (value == null) return "";
  return redactCliText(String(value), token)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, maxLength)
    .trim();
}

interface LocalState {
  token?: string;
  scopes?: string[];
  claim_id?: string;
  saved_at?: string;
}

// ---------------------------------------------------------------------------
// IO helpers (use injected deps)
// ---------------------------------------------------------------------------

/**
 * Parse JSON written by a local tool. Strips a leading UTF-8 BOM first —
 * Windows PowerShell `Set-Content -Encoding UTF8` prepends one (U+FEFF),
 * which makes a raw `JSON.parse` throw. Returns null on any parse failure so
 * callers keep their safe fallback (never throws).
 */
export function parseLocalJson(raw: string): unknown {
  try {
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readLocal(deps: CliDeps): Promise<LocalState | null> {
  try {
    if (!(await deps.fileExists(localPath(deps.cwd)))) return null;
    const raw = await deps.readFile(localPath(deps.cwd));
    return parseLocalJson(raw) as LocalState | null;
  } catch {
    return null;
  }
}

async function writeJson(deps: CliDeps, path: string, value: unknown): Promise<void> {
  await deps.mkdir(join(deps.cwd, OATHLOCK_DIR));
  await deps.writeFile(path, JSON.stringify(value, null, 2) + "\n");
}

async function removeExistingFile(deps: CliDeps, path: string): Promise<boolean> {
  try {
    if (!(await deps.fileExists(path))) return false;
    if (!deps.removeFile) return false;
    await deps.removeFile(path);
    return true;
  } catch {
    return false;
  }
}

interface RunState {
  run_id?: string;
  task_title?: string;
  started_at?: string;
}

/** Read the active run id from `.oathlock/run.json`. Missing/invalid → null. */
async function readRun(deps: CliDeps): Promise<RunState | null> {
  try {
    if (!(await deps.fileExists(runPath(deps.cwd)))) return null;
    const raw = await deps.readFile(runPath(deps.cwd));
    return parseLocalJson(raw) as RunState | null;
  } catch {
    return null;
  }
}

interface AdapterState {
  adapter_instance_id?: string;
  last_client_sequence?: number;
}

/** A fresh, bounded adapter-instance id. Uniqueness-only, not a security token. */
export function generateAdapterInstanceId(): string {
  return `adapter-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Read this process's persisted Work Signal adapter identity/sequence. Missing/invalid → null. */
async function readAdapterState(deps: CliDeps): Promise<AdapterState | null> {
  try {
    if (!(await deps.fileExists(adapterPath(deps.cwd)))) return null;
    const raw = await deps.readFile(adapterPath(deps.cwd));
    return parseLocalJson(raw) as AdapterState | null;
  } catch {
    return null;
  }
}

/** Load (or lazily create) this connection's adapter identity, and the next client sequence to use. */
async function nextAdapterSequence(deps: CliDeps): Promise<{ adapterInstanceId: string; clientSequence: number }> {
  const existing = await readAdapterState(deps);
  const adapterInstanceId = existing?.adapter_instance_id && existing.adapter_instance_id.length >= 8
    ? existing.adapter_instance_id
    : generateAdapterInstanceId();
  const clientSequence = (typeof existing?.last_client_sequence === "number" ? existing.last_client_sequence : 0) + 1;
  await writeJson(deps, adapterPath(deps.cwd), { adapter_instance_id: adapterInstanceId, last_client_sequence: clientSequence });
  return { adapterInstanceId, clientSequence };
}

/**
 * Pull the rule array out of a saved `/api/agent/rules` response, tolerating
 * both `{ rules: [...] }` and `{ rules: { items: [...] } }` (and a bare array).
 * Returns [] for anything unrecognized.
 */
export function extractLoadedRules(saved: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(saved)) return saved.filter((r) => r && typeof r === "object");
  if (!saved || typeof saved !== "object") return [];
  const obj = saved as Record<string, unknown>;
  const rules = obj.rules;
  if (Array.isArray(rules)) return rules.filter((r) => r && typeof r === "object");
  if (rules && typeof rules === "object") {
    const items = (rules as Record<string, unknown>).items;
    if (Array.isArray(items)) return items.filter((r) => r && typeof r === "object");
  }
  return [];
}

/**
 * Read `.oathlock/rules.json` (written by `oathlock rules`) and return the saved
 * rules. Missing/invalid/empty file → []. Never throws.
 */
async function readSavedRules(deps: CliDeps): Promise<Array<Record<string, unknown>>> {
  try {
    if (!(await deps.fileExists(rulesPath(deps.cwd)))) return [];
    const raw = await deps.readFile(rulesPath(deps.cwd));
    return extractLoadedRules(parseLocalJson(raw));
  } catch {
    return [];
  }
}

interface ApiResult {
  ok: boolean;
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  networkError?: string;
}

async function apiFetch(
  deps: CliDeps,
  url: string,
  init?: RequestInit,
): Promise<ApiResult> {
  try {
    const res = await deps.fetch(url, init);
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      json: null,
      text: "",
      networkError: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Build a one-line, token-safe description of a failed API result. */
function describeFailure(result: ApiResult, token?: string | null): string {
  if (result.networkError) {
    return `network error: ${redactToken(result.networkError, token)}`;
  }
  const apiMsg =
    (result.json && typeof result.json.error === "string" && result.json.error) ||
    result.text ||
    "(no response body)";
  return `HTTP ${result.status}: ${redactToken(String(apiMsg), token)}`;
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

interface ParsedArgs {
  positionals: string[];
  approved: boolean;
  force: boolean;
  skipBootstrap: boolean;
  file?: string;
  repo?: string;
  agentKind?: string;
  task?: string;
  phase?: string;
  baselineRun?: string;
  laterRun?: string;
  type?: string;
  summary?: string;
  scope?: string;
  correlationId?: string;
  parentEventId?: string;
  since?: string;
  limit?: string;
  through?: string;
  run?: string;
  evidenceRecord?: string;
  evidenceContract?: string;
  mode?: string;
}

function parseArgs(args: string[]): ParsedArgs {
  const positionals: string[] = [];
  let approved = false;
  let force = false;
  let skipBootstrap = false;
  let file: string | undefined;
  let repo: string | undefined;
  let agentKind: string | undefined;
  let task: string | undefined;
  let phase: string | undefined;
  let baselineRun: string | undefined;
  let laterRun: string | undefined;
  let type: string | undefined;
  let summary: string | undefined;
  let scope: string | undefined;
  let correlationId: string | undefined;
  let parentEventId: string | undefined;
  let since: string | undefined;
  let limit: string | undefined;
  let through: string | undefined;
  let run: string | undefined;
  let evidenceRecord: string | undefined;
  let evidenceContract: string | undefined;
  let mode: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--approved") {
      approved = true;
    } else if (a === "--force") {
      force = true;
    } else if (a === "--skip-bootstrap") {
      skipBootstrap = true;
    } else if (a === "--file" || a.startsWith("--file=")) {
      file = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--repo" || a.startsWith("--repo=")) {
      repo = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--agent-kind" || a.startsWith("--agent-kind=")) {
      agentKind = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--task" || a.startsWith("--task=")) {
      task = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--phase" || a.startsWith("--phase=")) {
      phase = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--baseline-run" || a.startsWith("--baseline-run=")) {
      baselineRun = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--later-run" || a.startsWith("--later-run=")) {
      laterRun = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--type" || a.startsWith("--type=")) {
      type = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--summary" || a.startsWith("--summary=")) {
      summary = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--scope" || a.startsWith("--scope=")) {
      scope = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--correlation-id" || a.startsWith("--correlation-id=")) {
      correlationId = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--parent-event-id" || a.startsWith("--parent-event-id=")) {
      parentEventId = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--since" || a.startsWith("--since=")) {
      since = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--limit" || a.startsWith("--limit=")) {
      limit = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--through" || a.startsWith("--through=")) {
      through = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--run" || a.startsWith("--run=")) {
      run = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--evidence-record" || a.startsWith("--evidence-record=")) {
      evidenceRecord = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--evidence-contract" || a.startsWith("--evidence-contract=")) {
      evidenceContract = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (a === "--mode" || a.startsWith("--mode=")) {
      mode = a.includes("=") ? a.split("=").slice(1).join("=") : args[++i];
    } else if (!a.startsWith("--")) {
      positionals.push(a);
    }
    // Unknown --flags are ignored on purpose (forward-compatible).
  }
  return { positionals, approved, force, skipBootstrap, file, repo, agentKind, task, phase, baselineRun, laterRun, type, summary, scope, correlationId, parentEventId, since, limit, through, run, evidenceRecord, evidenceContract, mode };
}

// ---------------------------------------------------------------------------
// Bootstrap — install the automatic agent workflow into repo instructions
// ---------------------------------------------------------------------------

interface WorkspaceConfig {
  agent_kind?: string;
}

/** Read non-secret workspace metadata written by init. Missing/invalid → null. */
async function readConfig(deps: CliDeps): Promise<WorkspaceConfig | null> {
  try {
    if (!(await deps.fileExists(configPath(deps.cwd)))) return null;
    return parseLocalJson(await deps.readFile(configPath(deps.cwd))) as WorkspaceConfig | null;
  } catch {
    return null;
  }
}

/**
 * Resolve the agent kind bootstrap should install for. The approved
 * connection's stored kind (config.json, written at init) is authoritative;
 * an explicit --agent-kind may only confirm it, never override it.
 */
async function resolveBootstrapKind(
  deps: CliDeps,
  requested: string | undefined,
): Promise<{ kind?: SupportedAgentKind; error?: string }> {
  const config = await readConfig(deps);
  const stored = (config?.agent_kind ?? "").trim().toLowerCase();
  const asked = (requested ?? "").trim().toLowerCase();

  if (asked && !(SUPPORTED_AGENT_KINDS as readonly string[]).includes(asked)) {
    return { error: `agent kind must be one of: ${SUPPORTED_AGENT_KINDS.join(", ")}.` };
  }
  if (stored && !(SUPPORTED_AGENT_KINDS as readonly string[]).includes(stored)) {
    return { error: `stored connection has an unsupported agent kind. Reconnect with: npx oathlock init --force --agent-kind <kind>` };
  }
  if (stored && asked && stored !== asked) {
    return {
      error: `this workspace's approved connection is ${AGENT_KIND_LABEL[stored as SupportedAgentKind]} (${stored}), not ${asked}. The approved connection identity is authoritative — run without --agent-kind, or reconnect with: npx oathlock init --force --agent-kind ${asked}`,
    };
  }
  const kind = (stored || asked) as SupportedAgentKind | "";
  if (!kind) {
    return { error: "could not determine the connected agent kind. Pass --agent-kind codex | claude-code | cursor | opencode | other." };
  }
  return { kind };
}

/** Install/update the managed workflow block. Shared by bootstrap and init. */
async function installWorkflow(deps: CliDeps, kind: SupportedAgentKind): Promise<{ ok: boolean; file: string; action: string }> {
  const target = bootstrapTargetFor(kind);
  const path = join(deps.cwd, target.file);
  const existing = (await deps.fileExists(path)) ? await deps.readFile(path) : null;
  const result = applyWorkflowBlock(existing, kind);
  if (!result.changed) return { ok: true, file: target.file, action: "unchanged" };
  const dir = dirname(path);
  if (dir && dir !== deps.cwd) await deps.mkdir(dir);
  await deps.writeFile(path, result.content);
  return { ok: true, file: target.file, action: result.action };
}

async function cmdBootstrap(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const sub = parsed.positionals[0];
  const local = await readLocal(deps);
  const connected = Boolean(local?.token);

  if (sub === "status") {
    const identity = await resolveBootstrapKind(deps, parsed.agentKind);
    if (!identity.kind) {
      deps.err(`bootstrap status: ${identity.error}`);
      return 1;
    }
    const target = bootstrapTargetFor(identity.kind);
    const path = join(deps.cwd, target.file);
    const content = (await deps.fileExists(path)) ? await deps.readFile(path) : null;
    const status = inspectWorkflowBlock(content, identity.kind);
    deps.out(`agent kind: ${AGENT_KIND_LABEL[identity.kind]} (${identity.kind})`);
    deps.out(`integration file: ${target.file}`);
    deps.out(`workflow: ${!status.present ? "missing" : status.current ? "installed" : "outdated"}`);
    deps.out(`managed block version: ${status.version ?? "(none)"}`);
    deps.out(`automatic loading: ${target.automatic ? "supported for this agent" : "not assured — manual integration required"}`);
    deps.out(`connection: ${connected ? "active token present" : "inactive (no local token) — the workflow file may exist, but OathLock commands will fail until a human reconnects"}`);
    if (!status.present) {
      deps.out(`Install it with: npx oathlock bootstrap${parsed.agentKind ? ` --agent-kind ${identity.kind}` : ""}`);
    } else if (!status.current) {
      deps.out("Update it with: npx oathlock bootstrap");
    }
    return status.present && status.current ? 0 : 1;
  }

  if (sub === "remove") {
    const identity = await resolveBootstrapKind(deps, parsed.agentKind);
    if (!identity.kind) {
      deps.err(`bootstrap remove: ${identity.error}`);
      return 1;
    }
    const target = bootstrapTargetFor(identity.kind);
    const path = join(deps.cwd, target.file);
    if (!(await deps.fileExists(path))) {
      deps.out(`No changes: ${target.file} does not exist.`);
      return 0;
    }
    const existing = await deps.readFile(path);
    const result = removeWorkflowBlock(existing);
    if (!result.changed) {
      deps.out(`No changes: no OathLock-managed block found in ${target.file}.`);
      return 0;
    }
    await deps.writeFile(path, result.content);
    deps.out(`Removed the OathLock-managed workflow block from ${target.file}.`);
    deps.out("User-authored content was preserved.");
    return 0;
  }

  if (sub !== undefined && sub !== "install") {
    deps.err("Usage: oathlock bootstrap [--agent-kind <kind>] | oathlock bootstrap status | oathlock bootstrap remove");
    return 1;
  }

  if (!connected) {
    deps.err("bootstrap failed: no approved connection found. Run: npx oathlock init");
    return 1;
  }
  const identity = await resolveBootstrapKind(deps, parsed.agentKind);
  if (!identity.kind) {
    deps.err(`bootstrap failed: ${identity.error}`);
    return 1;
  }

  const target = bootstrapTargetFor(identity.kind);
  const installed = await installWorkflow(deps, identity.kind);
  if (installed.action === "unchanged") {
    deps.out(`No changes needed: ${installed.file} already has the current OathLock workflow block.`);
  } else {
    deps.out(`Automatic OathLock workflow ${installed.action === "updated" ? "updated" : "installed"} in ${installed.file}`);
  }
  if (!target.automatic) {
    deps.out("Note: automatic loading is not assured for this agent kind. Point the agent at the file manually.");
  } else {
    deps.out(`${AGENT_KIND_LABEL[identity.kind]} reads ${installed.file} automatically — agents can now use OathLock during normal repo tasks.`);
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdInit(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  // init is a one-time setup step. If this workspace is already connected
  // (a token exists in .oathlock/local.json), reuse it instead of creating a
  // new claim — unless the human explicitly passes --force. The token is never
  // printed here.
  if (!parsed.force) {
    const existing = await readLocal(deps);
    if (existing?.token) {
      deps.out("This workspace already appears connected to OathLock.");
      deps.out(`  (token present in ${OATHLOCK_DIR}/local.json)`);
      deps.out("No new claim was created. To use the existing connection:");
      deps.out("  npx oathlock doctor   # verify setup + API reachability");
      deps.out("  npx oathlock rules    # fetch active workspace rules");
      deps.out("To force a brand-new connection: npx oathlock init --force");
      return 0;
    }
  }

  const base = apiBase(deps.env);
  const identity = resolveAgentKind(parsed.agentKind, deps.env);
  if (!identity.kind) {
    deps.err(`init failed: ${identity.error}`);
    return 1;
  }
  const agentKind = identity.kind;
  const repoHint = parsed.repo || deps.env.OATHLOCK_REPO_HINT || basename(deps.cwd) || "workspace";

  deps.out(`OathLock init — API ${base}`);

  const registerBody = {
    agent_kind: agentKind,
    repo_hint: repoHint,
    rule_targets: DEFAULT_RULE_TARGETS,
    capabilities: DEFAULT_CAPABILITIES,
    consent_mode: "human_required",
  };

  const reg = await apiFetch(deps, `${base}/api/agent/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(registerBody),
  });
  if (!reg.ok || !reg.json) {
    deps.err(`init failed: ${describeFailure(reg)}`);
    return 1;
  }

  const claimUrl = String(reg.json.claim_url || "");
  const claimId = String(reg.json.claim_id || "");
  const setupCode = String(reg.json.setup_code || ""); // secret, kept in memory only
  if (!claimUrl || !claimId || !setupCode) {
    deps.err("init failed: register response missing claim_url/claim_id/setup_code.");
    return 1;
  }

  deps.out("");
  deps.out("Have the repo owner approve this connection:");
  deps.out(`  ${claimUrl}`);
  if (reg.json.expires_at) deps.out(`  (expires ${String(reg.json.expires_at)})`);
  deps.out("");
  if (deps.openUrl) {
    try {
      await deps.openUrl(claimUrl);
    } catch {
      /* opening the browser is best-effort */
    }
  }

  // Poll claim status until approved (setup_code is required and stays secret).
  const interval = deps.pollIntervalMs ?? 2000;
  const maxPolls = deps.maxPolls ?? 150;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const statusUrl = `${base}/api/agent/claim-status?claim_id=${encodeURIComponent(
    claimId,
  )}&setup_code=${encodeURIComponent(setupCode)}`;

  deps.out("Waiting for human approval…");
  for (let i = 0; i < maxPolls; i++) {
    await sleep(interval);
    const poll = await apiFetch(deps, statusUrl);
    if (!poll.ok || !poll.json) {
      deps.err(`init failed while polling: ${describeFailure(poll, setupCode)}`);
      return 1;
    }
    const status = String(poll.json.status || "");
    if (status === "pending") continue;
    if (status === "rejected") {
      deps.err("init failed: the connection was rejected. Run init again to retry.");
      return 1;
    }
    if (status === "expired") {
      deps.err("init failed: the claim expired before approval. Run init again.");
      return 1;
    }
    if (status === "approved") {
      const token = typeof poll.json.token === "string" ? poll.json.token : "";
      if (!token) {
        deps.err(
          "init failed: approved, but the token was already retrieved. Delete .oathlock and run init again.",
        );
        return 1;
      }
      const scopes = Array.isArray(poll.json.scopes) ? (poll.json.scopes as string[]) : [];

      // Store the token ONCE in the gitignored local.json. Never printed in full.
      await writeJson(deps, localPath(deps.cwd), {
        token,
        scopes,
        claim_id: claimId,
        saved_at: new Date().toISOString(),
      } satisfies LocalState);

      // Store non-secret workspace metadata separately.
      await writeJson(deps, configPath(deps.cwd), {
        api_url: base,
        agent_kind: agentKind,
        repo_hint: repoHint,
        rule_targets: DEFAULT_RULE_TARGETS,
        capabilities: DEFAULT_CAPABILITIES,
      });

      deps.out("");
      deps.out("Connection approved.");
      deps.out(`  token  ${maskToken(token)} (saved to ${OATHLOCK_DIR}/local.json)`);
      deps.out(`  scopes ${scopes.join(", ") || "(none)"}`);
      deps.out(`Connected agent: ${AGENT_KIND_LABEL[agentKind]}`);

      // Install the repo-native automatic workflow so the connected agent uses
      // OathLock during normal tasks. Opt out with --skip-bootstrap. A bootstrap
      // failure never invalidates the approved connection.
      if (parsed.skipBootstrap) {
        deps.out("Skipped automatic workflow install (--skip-bootstrap).");
        deps.out(`Install it later with: npx oathlock bootstrap --agent-kind ${agentKind}`);
      } else {
        try {
          const installed = await installWorkflow(deps, agentKind);
          if (installed.action === "unchanged") {
            deps.out(`Automatic OathLock workflow already current in ${installed.file}`);
          } else {
            deps.out(`Automatic OathLock workflow installed in ${installed.file}`);
          }
          deps.out("Agents can now use OathLock during normal repo tasks.");
        } catch {
          deps.out("The connection is approved, but the automatic workflow could not be installed.");
          deps.out(`Install it manually with: npx oathlock bootstrap --agent-kind ${agentKind}`);
        }
      }
      deps.out("Next: oathlock rules");
      return 0;
    }
    deps.err(`init failed: unexpected status "${status}".`);
    return 1;
  }

  deps.err("init failed: timed out waiting for approval. Run init again once approved.");
  return 1;
}

async function cmdRules(deps: CliDeps): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/rules`, {
    headers: { authorization: `Bearer ${local.token}` },
  });
  if (!res.ok || !res.json) {
    deps.err(`rules failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  const body = res.json;
  deps.out(`mode: ${String(body.mode ?? "(unknown)")}`);
  if (body.message) deps.out(`message: ${String(body.message)}`);

  const instructions = Array.isArray(body.operating_instructions)
    ? (body.operating_instructions as string[])
    : [];
  if (instructions.length) {
    deps.out("operating instructions:");
    for (const ins of instructions) deps.out(`  - ${ins}`);
  }

  const rules = Array.isArray(body.rules) ? (body.rules as Array<Record<string, unknown>>) : [];
  deps.out(`rules: ${rules.length}`);
  for (const r of rules) {
    const title = r.title ?? r.name ?? r.id ?? "(untitled rule)";
    deps.out(`  - ${String(title)}`);
  }

  await writeJson(deps, rulesPath(deps.cwd), body);
  deps.out(`Saved full response to ${OATHLOCK_DIR}/rules.json`);

  // If a run is active, report how many rules were loaded so the dashboard shows
  // it. Best-effort and telemetry-only — never sends rule contents or the token.
  const run = await readRun(deps);
  if (run?.run_id && local.token) {
    await apiFetch(deps, `${base}/api/agent/run/status`, {
      method: "POST",
      headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        run_id: run.run_id,
        current_phase: "rules loaded",
        rules_loaded_count: rules.length,
      }),
    });
    deps.out(`Updated active run with rules_loaded_count: ${rules.length}`);
  }
  return 0;
}

async function cmdInbox(deps: CliDeps): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/inbox`, {
    headers: { authorization: `Bearer ${local.token}` },
  });
  if (!res.ok || !res.json) {
    deps.err(`inbox failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  const body = res.json;
  const instructions = Array.isArray(body.instructions)
    ? (body.instructions as Array<Record<string, unknown>>)
    : [];

  deps.out("Agent inbox");
  if (body.message) deps.out(`message: ${safeCliLine(body.message, local.token)}`);
  deps.out(`instructions: ${instructions.length}`);
  for (const item of instructions) {
    const id = safeCliLine(item.id, local.token, 80);
    const instruction = safeCliLine(item.instruction ?? item.message, local.token);
    deps.out(`  - ${id ? `${id.slice(0, 8)}: ` : ""}${instruction || "(empty instruction)"}`);
  }

  return 0;
}

async function cmdAssignments(deps: CliDeps): Promise<number> {
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  const res = await apiFetch(deps, `${apiBase(deps.env)}/api/agent/assignments`, {
    headers: { authorization: `Bearer ${local.token}` },
  });
  if (!res.ok || !res.json) {
    deps.err(`assignments failed: ${describeFailure(res, local.token)}`);
    return 1;
  }
  const assignments = Array.isArray(res.json.assignments) ? res.json.assignments as Array<Record<string, unknown>> : [];
  deps.out("Agent assignments");
  deps.out(`assignments: ${assignments.length}`);
  for (const item of assignments) {
    const id = safeCliLine(item.id, local.token, 80);
    const state = safeCliLine(item.state, local.token, 20);
    const task = safeCliLine(item.task, local.token, 500);
    const repository = safeCliLine(item.repository, local.token, 300);
    deps.out(`  - ${id}: ${state} | ${repository} | ${task}`);
    const allowed = Array.isArray(item.scope) ? item.scope.map((value) => safeCliLine(value, local.token, 300)).filter(Boolean) : [];
    const prohibited = Array.isArray(item.prohibited_scope) ? item.prohibited_scope.map((value) => safeCliLine(value, local.token, 300)).filter(Boolean) : [];
    const durationMs = typeof item.max_duration_ms === "number" ? item.max_duration_ms : null;
    const estimatedTokens = typeof item.max_estimated_tokens === "number" ? item.max_estimated_tokens : null;
    deps.out(`    allowed: ${allowed.length ? allowed.join(", ") : "none declared"}`);
    deps.out(`    prohibited: ${prohibited.length ? prohibited.join(", ") : "none declared"}`);
    deps.out(`    maximum duration: ${durationMs ? Math.ceil(durationMs / 60_000) : "unknown"} minutes`);
    deps.out(`    estimated-token budget: ${estimatedTokens ?? "unknown"} (reported boundary; provider enforcement unknown)`);
    deps.out(`    approval: ${safeCliLine(item.approval_policy, local.token, 80) || "unknown"}`);
    deps.out(`    evidence required: ${item.evidence_required === true ? "yes" : "no"}`);
  }
  return 0;
}

async function cmdHeartbeat(deps: CliDeps): Promise<number> {
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  const config = await readConfig(deps);
  const provider = config?.agent_kind || "other";
  const { adapterInstanceId, clientSequence } = await nextAdapterSequence(deps);
  const res = await apiFetch(deps, `${apiBase(deps.env)}/api/agent/presence/heartbeat`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      protocolVersion: "oathlock.presence.v1",
      adapterInstanceId,
      sequence: clientSequence,
      executionOrigin: "linked",
      provider,
      idempotencyKey: `heartbeat:${adapterInstanceId}:${clientSequence}`,
    }),
  });
  if (!res.ok || !res.json) {
    deps.err(`heartbeat failed: ${describeFailure(res, local.token)}`);
    return 1;
  }
  const leaseExpiresAt = res.json.lease_expires_at;
  deps.out(`Heartbeat lease accepted${leaseExpiresAt ? ` until ${safeCliLine(leaseExpiresAt, local.token, 80)}` : "."}`);
  return 0;
}

async function cmdAssignment(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const [decision, id] = parsed.positionals;
  if (!id || !["accept", "reject", "complete"].includes(decision ?? "")) {
    deps.err("Usage: oathlock assignment <accept|reject|complete> <id> [--run <id> --evidence-record <id>]");
    return 1;
  }
  if (decision === "complete" && (!parsed.run || !parsed.evidenceRecord)) {
    deps.err("Completing an assignment requires --run and --evidence-record.");
    return 1;
  }
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  const body: Record<string, string> = { decision };
  if (decision === "complete") {
    body.run_id = parsed.run!;
    body.evidence_record_id = parsed.evidenceRecord!;
  }
  const res = await apiFetch(deps, `${apiBase(deps.env)}/api/agent/assignments/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.json) {
    deps.err(`assignment ${decision} failed: ${describeFailure(res, local.token)}`);
    return 1;
  }
  deps.out(`Assignment ${safeCliLine(id, local.token, 80)}: ${decision === "complete" ? "completed" : `${decision}ed`}`);
  return 0;
}

async function cmdRunStart(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }

  const repoHint = parsed.repo || deps.env.OATHLOCK_REPO_HINT || basename(deps.cwd) || "workspace";
  const runMode = parsed.mode ?? "solo";
  if (runMode !== "solo" && runMode !== "coordinated" && runMode !== "assurance") {
    deps.err("run start failed: --mode must be solo, coordinated, or assurance.");
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/run/start`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      task_title: parsed.task ?? null,
      repo_hint: repoHint,
      run_mode: runMode,
    }),
  });
  if (!res.ok || !res.json) {
    deps.err(`run start failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  const runId = typeof res.json.run_id === "string" ? res.json.run_id : "";
  if (!runId) {
    deps.err("run start failed: response missing run_id.");
    return 1;
  }

  await writeJson(deps, runPath(deps.cwd), {
    run_id: runId,
    task_title: parsed.task ?? null,
    started_at: new Date().toISOString(),
  });

  deps.out(`Run started — your agent is now visible in the OathLock dashboard.`);
  if (parsed.task) deps.out(`  task: ${parsed.task}`);
  deps.out(`  run id saved to ${OATHLOCK_DIR}/run.json`);
  return 0;
}

async function cmdRunStatus(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }

  const run = await readRun(deps);
  if (!run?.run_id) {
    deps.err("No active run. Start one first: oathlock run start --task \"...\"");
    return 1;
  }

  const phase = parsed.phase;
  if (!phase) {
    deps.err('Usage: oathlock run status --phase "reading files"');
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/run/status`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
    body: JSON.stringify({ run_id: run.run_id, current_phase: phase }),
  });
  if (!res.ok || !res.json) {
    deps.err(`run status failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  deps.out(`phase: ${phase}`);
  deps.out(`status: ${String(res.json.status ?? "working")}`);
  return 0;
}

async function cmdRun(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const sub = parsed.positionals[0];
  switch (sub) {
    case "start":
      return cmdRunStart(deps, parsed);
    case "status":
      return cmdRunStatus(deps, parsed);
    default:
      deps.err('Usage: oathlock run start --task "..."  |  oathlock run status --phase "..."');
      return 1;
  }
}

const WORK_SIGNAL_PROTOCOL_VERSION = "oathlock.work-signal.v1";

/** Emit a Work Signal: this connection's own, versioned, replay-safe activity event. */
async function cmdSignalEmit(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  if (!parsed.type || !parsed.summary) {
    deps.err('Usage: oathlock signal emit --type WORKING --summary "..." [--repo <repo>] [--scope a,b] [--correlation-id <id>] [--parent-event-id <id>]');
    return 1;
  }
  const run = await readRun(deps);
  const { adapterInstanceId, clientSequence } = await nextAdapterSequence(deps);
  const repo = parsed.repo || deps.env.OATHLOCK_REPO_HINT || basename(deps.cwd) || "workspace";
  const scope = parsed.scope ? parsed.scope.split(",").map((s) => s.trim()).filter(Boolean) : [];

  const res = await apiFetch(deps, `${base}/api/agent/signals`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      protocolVersion: WORK_SIGNAL_PROTOCOL_VERSION,
      adapterInstanceId,
      clientSequence,
      idempotencyKey: `${adapterInstanceId}:${clientSequence}`,
      type: parsed.type,
      source: "reported",
      summary: parsed.summary,
      scope,
      repo,
      correlationId: parsed.correlationId,
      parentEventId: parsed.parentEventId,
      runId: run?.run_id ?? null,
    }),
  });
  if (!res.ok || !res.json) {
    deps.err(`signal emit failed: ${describeFailure(res, local.token)}`);
    return 1;
  }
  const signal = (res.json.signal ?? {}) as Record<string, unknown>;
  deps.out(`Work Signal recorded — server_sequence ${String(signal.server_sequence ?? "?")}`);
  return 0;
}

/** Replay Work Signals for this workspace since a cursor (defaults to this connection's own persisted cursor). */
async function cmdSignalReplay(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  const query = new URLSearchParams();
  if (parsed.since) query.set("since", parsed.since);
  if (parsed.limit) query.set("limit", parsed.limit);
  const qs = query.toString();

  const res = await apiFetch(deps, `${base}/api/agent/signals${qs ? `?${qs}` : ""}`, {
    headers: { authorization: `Bearer ${local.token}` },
  });
  if (!res.ok || !res.json) {
    deps.err(`signal replay failed: ${describeFailure(res, local.token)}`);
    return 1;
  }
  const signals = Array.isArray(res.json.signals) ? (res.json.signals as Array<Record<string, unknown>>) : [];
  deps.out(`cursor: ${String(res.json.cursor ?? "0")}`);
  deps.out(`signals: ${signals.length}`);
  for (const s of signals) {
    deps.out(`  - [${String(s.server_sequence)}] ${String(s.type)}: ${safeCliLine(s.summary, local.token)}`);
  }
  return 0;
}

/** Self-acknowledge Work Signals through a server sequence: confirms this connection durably has them. */
async function cmdSignalAck(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  const throughSequence = Number(parsed.through);
  if (!parsed.through || !Number.isSafeInteger(throughSequence) || throughSequence < 0) {
    deps.err("Usage: oathlock signal ack --through <serverSequence>");
    return 1;
  }
  const res = await apiFetch(deps, `${base}/api/agent/signals/ack`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}`, "content-type": "application/json" },
    body: JSON.stringify({ throughSequence }),
  });
  if (!res.ok || !res.json) {
    deps.err(`signal ack failed: ${describeFailure(res, local.token)}`);
    return 1;
  }
  deps.out(`acked_through: ${String(res.json.acked_through ?? throughSequence)}`);
  return 0;
}

async function cmdSignal(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const sub = parsed.positionals[0];
  switch (sub) {
    case "emit":
      return cmdSignalEmit(deps, parsed);
    case "replay":
      return cmdSignalReplay(deps, parsed);
    case "ack":
      return cmdSignalAck(deps, parsed);
    default:
      deps.err('Usage: oathlock signal emit --type <TYPE> --summary "..."  |  oathlock signal replay [--since N]  |  oathlock signal ack --through N');
      return 1;
  }
}

/**
 * Fetch and print the conservative two-run comparison. Prints exactly what the
 * server returns — it never fabricates token/cost or quality gains. Usage is
 * shown only when both runs recorded metadata; quality only when judged.
 */
async function cmdCompare(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }
  const baseline = parsed.baselineRun;
  const later = parsed.laterRun;
  if (!baseline || !later) {
    deps.err("Usage: oathlock compare --baseline-run <id> --later-run <id>");
    return 1;
  }

  const url = `${base}/api/agent/compare?baseline=${encodeURIComponent(baseline)}&later=${encodeURIComponent(later)}`;
  const res = await apiFetch(deps, url, { headers: { authorization: `Bearer ${local.token}` } });
  if (!res.ok || !res.json) {
    deps.err(`compare failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  const c = (res.json.comparison ?? {}) as Record<string, unknown>;
  deps.out(`Two-run comparison: ${baseline} → ${later}`);

  // Snapshot-availability is derived robustly: prefer the explicit flags, but fall
  // back to the limitation text so an older deployment (that emits the limitation
  // but not the flags) still renders honestly instead of "not evaluated"/"0 → 0".
  const limitations = Array.isArray(c.limitations) ? (c.limitations as string[]) : [];
  const limitationsText = limitations.join("\n");
  const verdictText = typeof c.honest_verdict === "string" ? c.honest_verdict : "";
  const ruleHealthSnapshotUnavailable =
    c.rule_health_snapshot_available === false ||
    /Rule Health snapshot unavailable for this run/i.test(`${limitationsText}\n${verdictText}`);
  const behaviorSnapshotUnavailable =
    c.behavior_snapshot_available === false ||
    /Behavioral counts are unavailable|behavior snapshot was not recovered/i.test(limitationsText) ||
    // Deployment skew: an older server may emit only the Rule Health limitation.
    // For an unrecoverable old run the behavior snapshot is gone too, so its
    // zeroed counts are equally meaningless — never present them as real.
    ruleHealthSnapshotUnavailable;

  const rh = c.rule_health_result as { evaluated?: boolean; dominant?: string | null } | null;
  if (rh?.evaluated) deps.out(`rule health: ${String(rh.dominant ?? "(evaluated)")}`);
  else if (ruleHealthSnapshotUnavailable) deps.out("rule health: snapshot unavailable (see limitations)");
  else deps.out("rule health: not evaluated");

  // Zeroed behavior counts are misleading when a snapshot could not be recovered;
  // show an honest note instead of "0 → 0".
  const behavioral = Array.isArray(c.behavioral_delta)
    ? (c.behavioral_delta as Array<Record<string, unknown>>)
    : [];
  if (behaviorSnapshotUnavailable) {
    deps.out("behavior: snapshot unavailable");
  } else if (behavioral.length) {
    deps.out("behavior (before → after):");
    for (const m of behavioral) {
      deps.out(`  ${String(m.label)}: ${String(m.before)} → ${String(m.after)} (${formatBehaviorChange(m)})`);
    }
  }

  const usage = (c.usage_delta ?? {}) as Record<string, unknown>;
  if (usage.available) {
    deps.out(`tokens: ${String(usage.totalTokensBefore)} → ${String(usage.totalTokensAfter)}`);
    deps.out(`cost: ${String(usage.costBefore)} → ${String(usage.costAfter)}`);
  } else {
    deps.out(`usage: ${String(usage.message ?? "unavailable")}`);
  }

  const quality = (c.output_quality_delta ?? {}) as Record<string, unknown>;
  // Always surface the quality message: presence-only when both runs supplied
  // signals, an honest "not compared" when asymmetric, and the unjudgeable copy
  // (with a measurable hint) when neither did. Never a quality-improvement claim.
  if (quality.message) deps.out(`output quality: ${String(quality.message)}`);
  if (!quality.judgeable) {
    const hint = Array.isArray(quality.hint) ? (quality.hint as string[]) : [];
    if (hint.length) {
      deps.out("  How to make this measurable:");
      for (const h of hint) deps.out(`    - ${h}`);
    }
  }

  if (c.honest_verdict) deps.out(`verdict: ${String(c.honest_verdict)}`);
  for (const l of limitations) deps.out(`  - ${l}`);
  return 0;
}

/** Print the rule_health section of a session result, if present and evaluated. */
function printRuleHealth(deps: CliDeps, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const rh = raw as Record<string, unknown>;
  if (rh.evaluated !== true) return;

  const summary = (rh.summary && typeof rh.summary === "object" ? rh.summary : {}) as Record<
    string,
    unknown
  >;
  deps.out("rule health:");
  // Only print non-zero buckets to keep output focused; order is stable.
  for (const key of [
    "followed",
    "violated",
    "needs_review",
    "not_applicable",
    "too_vague",
    "obsolete",
  ]) {
    const n = Number(summary[key] ?? 0);
    if (n > 0) deps.out(`  ${key}: ${n}`);
  }

  const items = Array.isArray(rh.items) ? (rh.items as Array<Record<string, unknown>>) : [];
  for (const it of items) {
    const status = String(it.status ?? "needs_review");
    const title = String(it.title ?? it.rule_id ?? "(untitled rule)");
    const reason = String(it.reason ?? "");
    deps.out(`  - ${status}: ${title}${reason ? ` — ${reason}` : ""}`);
  }
}

function rulesMessageForCli(candidateCount: number, ruleLikeFindingsCount: number): string {
  if (candidateCount <= 0) {
    return ruleLikeFindingsCount > 0
      ? "No new rule candidates were created. Rule-like findings were kept as findings only; review the active rule health before promoting anything."
      : "No new rule candidates were created from this session.";
  }
  return candidateCount === 1
    ? "1 rule candidate for review."
    : `${candidateCount} rule candidates for review.`;
}

function formatBehaviorChange(m: Record<string, unknown>): string {
  const key = String(m.key ?? "");
  const before = Number(m.before);
  const after = Number(m.after);
  const change = String(m.change ?? "unchanged");
  if (key === "failedCommands" && after > before && change !== "worsened") {
    return `${change}; review manually`;
  }
  if (key === "verification") {
    if (before === 0 && after === 1) return "present in later run";
    if (before === 1 && after === 0) return "missing in later run; review manually";
    if (before === 1 && after === 1) return "present in both";
    if (before === 0 && after === 0) return "absent in both";
  }
  return change;
}

async function cmdSubmitSession(deps: CliDeps, parsed: ParsedArgs): Promise<number> {
  const file = parsed.file || parsed.positionals[0];
  if (!file) {
    deps.err("Usage: oathlock submit-session <file> --approved");
    return 1;
  }

  // Human-approval gate: fail BEFORE reading the file or contacting the API.
  if (!parsed.approved) {
    deps.err(
      "Refusing to submit without explicit approval. Re-run with --approved after a human has reviewed and redacted the session.",
    );
    return 1;
  }

  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }

  let sessionText: string;
  try {
    sessionText = await deps.readFile(join(deps.cwd, file));
  } catch {
    // Allow absolute / already-resolved paths too.
    try {
      sessionText = await deps.readFile(file);
    } catch {
      deps.err(`submit-session failed: could not read file "${file}".`);
      return 1;
    }
  }

  let evidenceContract: unknown;
  if (parsed.evidenceContract) {
    let contractText: string;
    try {
      contractText = await deps.readFile(join(deps.cwd, parsed.evidenceContract));
    } catch {
      try {
        contractText = await deps.readFile(parsed.evidenceContract);
      } catch {
        deps.err(`submit-session failed: could not read Evidence Contract "${parsed.evidenceContract}".`);
        return 1;
      }
    }
    try {
      evidenceContract = JSON.parse(contractText);
    } catch {
      deps.err("submit-session failed: Evidence Contract must be valid JSON.");
      return 1;
    }
  }

  // Send the rules this workspace currently has loaded (from `oathlock rules`)
  // so the server can evaluate rule health. We do NOT self-report followed/
  // violated — observed evidence is the source of truth, not the agent's claim.
  const rulesLoaded = await readSavedRules(deps);

  // Debug-safe signal: shows whether .oathlock/rules.json was picked up. Prints
  // only a count — never tokens, never file/session contents.
  deps.out(`loaded rules: ${rulesLoaded.length}`);

  // Link to the active run (if any) so the dashboard can attach the session and
  // mark the run completed. We send only the run id — never run/session content.
  const run = await readRun(deps);

  const sessionFormat = inferSessionFormat(file);
  const res = await apiFetch(deps, `${base}/api/agent/session`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${local.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      session_format: sessionFormat,
      redaction_status: "human_reviewed",
      human_approved_submission: true,
      session_text: sessionText,
      rules_loaded: rulesLoaded,
      rules_followed: [],
      rules_violated: [],
      ...(evidenceContract !== undefined ? { evidence_contract: evidenceContract } : {}),
      ...(run?.run_id ? { run_id: run.run_id } : {}),
    }),
  });
  if (!res.ok || !res.json) {
    deps.err(`submit-session failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  const body = res.json;
  const rules = (body.rules && typeof body.rules === "object" ? body.rules : {}) as Record<
    string,
    unknown
  >;
  deps.out(`ok: ${String(body.ok ?? false)}`);
  deps.out(`source_quality: ${String(body.source_quality ?? "(unknown)")}`);

  // parser_confidence is an object from the API; print its fields, not [object Object].
  const pc =
    body.parser_confidence && typeof body.parser_confidence === "object"
      ? (body.parser_confidence as Record<string, unknown>)
      : null;
  if (pc) {
    deps.out(`parser_confidence: ${String(pc.confidence ?? "(unknown)")}`);
    if (pc.reason !== undefined) deps.out(`parser_reason: ${String(pc.reason)}`);
    if (pc.turnsDetected !== undefined) deps.out(`turns_detected: ${String(pc.turnsDetected)}`);
    if (pc.commandsDetected !== undefined)
      deps.out(`commands_detected: ${String(pc.commandsDetected)}`);
    if (pc.filesEdited !== undefined) deps.out(`files_edited: ${String(pc.filesEdited)}`);
    if (pc.usageFieldsDetected !== undefined)
      deps.out(`usage_fields_detected: ${String(pc.usageFieldsDetected)}`);
  } else {
    // Fallback for a scalar confidence value.
    deps.out(`parser_confidence: ${String(body.parser_confidence ?? "(unknown)")}`);
  }

  deps.out(`findings_count: ${String(body.findings_count ?? 0)}`);
  if (typeof body.evidence_contract_id === "string" && body.evidence_contract_id) {
    deps.out(`evidence contract id: ${body.evidence_contract_id}`);
  }

  // Measurability block — the objective signals OathLock could extract from the
  // session. Printed only when at least one signal exists; never invents one.
  const ms =
    body.measurable_signals && typeof body.measurable_signals === "object"
      ? (body.measurable_signals as Record<string, unknown>)
      : null;
  if (ms && ms.hasObjectiveSignals === true) {
    deps.out("measurable signals:");
    deps.out(`  changed files: ${String(ms.changedFiles ?? 0)}`);
    deps.out(`  tests: ${String(ms.tests ?? "not supplied")}`);
    deps.out(`  build: ${String(ms.build ?? "not supplied")}`);
    deps.out(`  lint: ${String(ms.lint ?? "not supplied")}`);
    deps.out(`  human approval: ${String(ms.humanApproval ?? "not supplied")}`);
  }

  const needsReviewCount = Number.isFinite(Number(rules.needsReviewCount))
    ? Number(rules.needsReviewCount)
    : 0;
  const ruleLikeFindingsCount = Number.isFinite(Number(rules.ruleLikeFindingsCount))
    ? Number(rules.ruleLikeFindingsCount)
    : 0;
  deps.out(`rule candidates: ${needsReviewCount} for review`);
  if (ruleLikeFindingsCount > 0 && needsReviewCount === 0) {
    deps.out(`rule-like findings: ${ruleLikeFindingsCount}`);
  }
  // Rules are NEVER auto-activated — every candidate requires human promotion.
  deps.out(`new recommended rules for review: ${needsReviewCount}`);
  deps.out(`rules message: ${rulesMessageForCli(needsReviewCount, ruleLikeFindingsCount)}`);

  printRuleHealth(deps, body.rule_health);

  // Run linkage status — surfaced so a submission is never treated as proof-ready
  // when the run could not be linked or its snapshot was not persisted.
  if (run?.run_id) {
    const linked = body.run_linked === true;
    deps.out(`run linked: ${linked ? "true" : "false"}`);
    if (typeof body.linked_run_id === "string" && body.linked_run_id) {
      deps.out(`linked run id: ${String(body.linked_run_id)}`);
    }
    deps.out(`snapshots persisted: ${body.snapshots_persisted === true ? "true" : "false"}`);
    const warnings = Array.isArray(body.warnings) ? (body.warnings as string[]) : [];
    for (const w of warnings) deps.err(`warning: ${redactToken(w, local.token)}`);
    if (!linked) {
      deps.err(
        "Two-run proof will not be available for this run because the submission was not linked. Ensure the run was started by this connected workspace, then resubmit.",
      );
    }
  }

  if (body.next_step) deps.out(`next_step: ${String(body.next_step)}`);
  return 0;
}

async function cmdDoctor(deps: CliDeps): Promise<number> {
  const base = apiBase(deps.env);
  let failed = false;
  const check = (ok: boolean, label: string) => {
    if (!ok) failed = true;
    deps.out(`[${ok ? "PASS" : "FAIL"}] ${label}`);
  };

  const hasLocal = await deps.fileExists(localPath(deps.cwd));
  check(hasLocal, `${OATHLOCK_DIR}/local.json exists`);

  const local = hasLocal ? await readLocal(deps) : null;
  const hasToken = Boolean(local?.token);
  check(hasToken, "token present");

  // API base is informational, but always reported.
  deps.out(`[INFO] API base: ${base}`);

  if (!hasToken) {
    deps.out("[SKIP] /api/agent/rules (no token)");
    deps.err("doctor: not connected. Run: oathlock init");
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/rules`, {
    headers: { authorization: `Bearer ${local!.token}` },
  });
  if (res.ok) {
    check(true, "/api/agent/rules reachable and authorized");
  } else {
    check(false, `/api/agent/rules — ${describeFailure(res, local!.token)}`);
  }

  // Capability negotiation (Gate 3): compare what this CLI implements against
  // the server's live adapter contract, not a bundled copy that can drift.
  const contractRes = await apiFetch(deps, `${base}/api/agent/contract`);
  if (contractRes.ok && contractRes.json && Array.isArray(contractRes.json.actions)) {
    const serverActions = contractRes.json.actions as AdapterAction[];
    const { supported, unsupported } = negotiateAdapterActions(CLI_IMPLEMENTED_ACTIONS, serverActions);
    deps.out(`[INFO] adapter contract: ${supported.length} action(s) recognized by the server, ${unsupported.length} not`);
    for (const id of unsupported) deps.out(`[WARN] "${id}" is not recognized by the server's current adapter contract`);
  } else {
    deps.out("[INFO] adapter contract: unreachable, skipping capability negotiation");
  }

  return failed ? 1 : 0;
}

/**
 * Rotate this connection's own token: the server mints a new one and revokes
 * the old one, with a brief overlap so there's never a window with zero valid
 * tokens. Unlike disconnect/init, this never re-triggers human approval — the
 * connection identity and history are untouched, only the credential changes.
 */
async function cmdRotateToken(deps: CliDeps): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No token found. Run: oathlock init");
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/rotate-token`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}` },
  });
  if (!res.ok || !res.json || typeof res.json.token !== "string") {
    deps.err(`rotate-token failed: ${describeFailure(res, local.token)}`);
    return 1;
  }

  await writeJson(deps, localPath(deps.cwd), { ...local, token: res.json.token, saved_at: new Date().toISOString() });
  deps.out(`Token rotated — new token saved to ${OATHLOCK_DIR}/local.json (${maskToken(res.json.token)}). The old token is now revoked.`);
  return 0;
}

async function cmdDisconnect(deps: CliDeps): Promise<number> {
  const base = apiBase(deps.env);
  const local = await readLocal(deps);
  if (!local?.token) {
    deps.err("No local OathLock connection found.");
    return 1;
  }

  const res = await apiFetch(deps, `${base}/api/agent/disconnect`, {
    method: "POST",
    headers: { authorization: `Bearer ${local.token}` },
  });
  const serverDisconnected = res.ok;
  deps.out(`server disconnected: ${serverDisconnected ? "yes" : "no"}`);
  if (!serverDisconnected) {
    deps.err(`server error: ${describeFailure(res, local.token)}`);
  }

  const localTokenRemoved = await removeExistingFile(deps, localPath(deps.cwd));
  const runCacheRemoved = await removeExistingFile(deps, runPath(deps.cwd));
  const rulesCacheRemoved = await removeExistingFile(deps, rulesPath(deps.cwd));

  deps.out(`local token removed: ${localTokenRemoved ? "yes" : "no"}`);
  deps.out(`run cache removed: ${runCacheRemoved ? "yes" : "no"}`);
  deps.out(`rules cache removed: ${rulesCacheRemoved ? "yes" : "no"}`);

  return serverDisconnected && localTokenRemoved ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

const USAGE = `oathlock — local CLI for OathLock Agent Join

Usage:
  oathlock init                              Connect this workspace (one-time, human-approved)
  oathlock init --force                      Force a new claim even if already connected
  oathlock init --skip-bootstrap             Connect without installing the automatic workflow
  oathlock bootstrap [--agent-kind <kind>]   Install/update the automatic agent workflow in repo instructions
  oathlock bootstrap status                  Report integration file, installed/missing/outdated, block version
  oathlock bootstrap remove                  Remove only the OathLock-managed block (user content preserved)
  oathlock doctor                            Check local setup + API reachability
  oathlock rotate-token                      Rotate this connection's token (no re-approval needed)
  oathlock disconnect                        Revoke this connection and remove local volatile files
  oathlock run start --task "..." [--mode solo|coordinated|assurance]
  oathlock inbox                             Pull instructions with the CLI
  oathlock heartbeat                         Report one authenticated linked-agent lease
  oathlock assignments                       List bounded assignments for this agent
  oathlock assignment <decision> <id>         Accept, reject, or complete an assignment
  oathlock rules                             Fetch active workspace rules
  oathlock run status --phase "..."          Report the current phase to the dashboard
  oathlock submit-session <file> --approved [--evidence-contract <json>]
                                         Submit an approved, redacted session and optional structured contract
  oathlock compare --baseline-run <id> --later-run <id>   Conservative two-run proof
  oathlock signal emit --type <TYPE> --summary "..."      Record a Work Signal for this connection
  oathlock signal replay [--since N] [--limit N]          Replay Work Signals for this workspace
  oathlock signal ack --through N                         Self-acknowledge signals through a sequence

First-time setup runs init once; after approval it installs a repo-native
workflow (AGENTS.md for Codex/OpenCode, CLAUDE.md for Claude Code, a Cursor
rule for Cursor) so supported agents use OathLock during normal tasks without
"use OathLock" in every prompt. OathLock does not intercept arbitrary external
agent sessions — automatic behavior depends on the agent reading those repo
instructions. A returning workspace (where .oathlock/local.json already has a
token) should use doctor then rules.

In every governed task, agents prepare a redacted OathLock Evidence Draft automatically;
humans approve that exact draft; OathLock records it only after approval.
Every agent run: doctor → run start → inbox → rules → (work) → evidence draft → waiting status.
run telemetry is status-only; it never uploads source code or secrets.

Environment:
  OATHLOCK_API_URL   API base (default ${DEFAULT_API_URL}; use http://localhost:3000 for local dev)
  --agent-kind <kind>  Claim identity: codex | claude-code | cursor | opencode | other
  OATHLOCK_AGENT_KIND  Agent-kind fallback when --agent-kind is omitted
  OATHLOCK_REPO_HINT   Override repo hint for init`;

/** Run the CLI. Returns a process exit code. */
export async function run(argv: string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = argv;
  const parsed = parseArgs(rest);

  switch (command) {
    case "init":
      return cmdInit(deps, parsed);
    case "bootstrap":
      return cmdBootstrap(deps, parsed);
    case "rules":
      return cmdRules(deps);
    case "inbox":
      return cmdInbox(deps);
    case "heartbeat":
      return cmdHeartbeat(deps);
    case "assignments":
      return cmdAssignments(deps);
    case "assignment":
      return cmdAssignment(deps, parsed);
    case "run":
      return cmdRun(deps, parsed);
    case "signal":
      return cmdSignal(deps, parsed);
    case "compare":
    case "proof":
      return cmdCompare(deps, parsed);
    case "submit-session":
      return cmdSubmitSession(deps, parsed);
    case "doctor":
      return cmdDoctor(deps);
    case "rotate-token":
      return cmdRotateToken(deps);
    case "disconnect":
      return cmdDisconnect(deps);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      deps.out(USAGE);
      return command ? 0 : 1;
    default:
      deps.err(`Unknown command: ${command}`);
      deps.out(USAGE);
      return 1;
  }
}
