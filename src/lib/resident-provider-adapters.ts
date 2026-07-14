import { spawn } from "node:child_process";
import { isAbsolute, join, resolve } from "node:path";
import { redactSession } from "@/lib/session-redaction";
import { extractCost, extractTokenUsage } from "@/lib/usage-normalization";

export type ProviderExecutionMode = "read_only" | "workspace_write";

export interface ProviderLaunchGrant {
  grantId: string;
  repositoryRoot: string;
  task: string;
  allowedPaths: string[];
  prohibitedPaths: string[];
  maxDurationMs: number;
  executionMode: ProviderExecutionMode;
}

export interface ProviderProcessSpec {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin: string;
  shell: false;
}

export interface ProviderUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
}

export interface ProviderResult {
  resultText: string | null;
  sessionId: string | null;
  providerReportedError: boolean;
  /** Extracted from the provider's own JSON events. Null fields mean the provider never reported that value — never estimated. */
  usage: ProviderUsage | null;
}

/**
 * The provider CLI's stream-json events already carry usage/cost — Claude
 * Code's final `result` event and Codex's `turn.completed`/`token_count`
 * events. Scans every event and keeps the last reported usage block (later
 * events report cumulative totals, so last-wins beats summing per-event
 * deltas and risking double count).
 */
function extractProviderUsage(events: Array<Record<string, unknown>>): ProviderUsage | null {
  const merged: ProviderUsage = { inputTokens: null, outputTokens: null, totalTokens: null, costUsd: null };
  let sawAny = false;
  for (const event of events) {
    const tokens = extractTokenUsage(event);
    const cost = extractCost(event);
    if (tokens.usage === null && cost.costUsd === null) continue;
    sawAny = true;
    if (tokens.usage?.input != null) merged.inputTokens = tokens.usage.input;
    if (tokens.usage?.output != null) merged.outputTokens = tokens.usage.output;
    if (tokens.usage?.total != null) merged.totalTokens = tokens.usage.total;
    if (cost.costUsd != null) merged.costUsd = cost.costUsd;
  }
  return sawAny ? merged : null;
}

const MAX_CAPTURE_BYTES = 1024 * 1024;

function validateGrant(grant: ProviderLaunchGrant): ProviderLaunchGrant & { repositoryRoot: string } {
  const repositoryRoot = resolve(grant.repositoryRoot);
  if (!/^[a-zA-Z0-9._:-]{8,100}$/.test(grant.grantId)) throw new Error("Provider grant id is invalid.");
  const task = grant.task.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!task || task.length > 1_000) throw new Error("Provider task is invalid.");
  if (!Number.isSafeInteger(grant.maxDurationMs) || grant.maxDurationMs < 1_000 || grant.maxDurationMs > 86_400_000) throw new Error("Provider duration is invalid.");
  const normalizePaths = (paths: string[], required: boolean) => {
    if (!Array.isArray(paths) || (required && paths.length === 0) || paths.length > 100) throw new Error("Provider path bounds are invalid.");
    return [...new Set(paths.map((path) => {
      if (typeof path !== "string" || !path.trim() || path.length > 500 || isAbsolute(path)) throw new Error("Provider paths must be bounded repository-relative paths.");
      const normalized = path.replace(/\\/g, "/");
      if (normalized.split("/").includes("..")) throw new Error("Provider paths must remain inside the repository.");
      return normalized;
    }))];
  };
  return { ...grant, repositoryRoot, task, allowedPaths: normalizePaths(grant.allowedPaths, true), prohibitedPaths: normalizePaths(grant.prohibitedPaths, false) };
}

function providerPrompt(grant: ProviderLaunchGrant): string {
  return [
    "You are executing a bounded OathLock launch grant.",
    `Grant: ${grant.grantId}`,
    `Task: ${grant.task}`,
    `Mode: ${grant.executionMode}`,
    `Allowed paths: ${grant.allowedPaths.join(", ")}`,
    `Prohibited paths: ${grant.prohibitedPaths.join(", ") || "none"}`,
    "Do not read or reveal credentials, .env files, or .oathlock/local.json.",
    "Stay inside the repository and allowed path scope. Do not delegate to another agent.",
    grant.executionMode === "read_only" ? "Do not modify files." : "Modify only allowed paths.",
    "Return a concise result with changed files, verification performed, failures, and limitations. Do not claim success without observed evidence.",
  ].join("\n");
}

function selectedEnvironment(provider: "codex" | "claude-code"): NodeJS.ProcessEnv {
  const common = ["PATH", "Path", "SystemRoot", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "HTTPS_PROXY", "HTTP_PROXY", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"];
  const providerKeys = provider === "codex"
    ? ["CODEX_HOME", "OPENAI_API_KEY"]
    : ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_GIT_BASH_PATH"];
  const env: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV ?? "production", OATHLOCK_RESIDENT_CHILD: "1" };
  for (const key of [...common, ...providerKeys]) if (process.env[key] !== undefined) env[key] = process.env[key];
  return env;
}

export function buildCodexLaunchSpec(input: ProviderLaunchGrant, executable = "codex"): ProviderProcessSpec {
  const grant = validateGrant(input);
  const windowsNpmEntry = process.platform === "win32" && executable === "codex" && process.env.APPDATA
    ? join(process.env.APPDATA, "npm", "node_modules", "@openai", "codex", "bin", "codex.js")
    : null;
  return {
    executable: windowsNpmEntry ? process.execPath : executable,
    args: [...(windowsNpmEntry ? [windowsNpmEntry] : []), "exec", "--ignore-user-config", "-c", "mcp_servers={}", "--json", "--ephemeral", "--sandbox", grant.executionMode === "read_only" ? "read-only" : "workspace-write", "-C", grant.repositoryRoot, "-"],
    cwd: grant.repositoryRoot,
    env: selectedEnvironment("codex"),
    stdin: providerPrompt(grant),
    shell: false,
  };
}

export function buildClaudeCodeLaunchSpec(input: ProviderLaunchGrant, executable = "claude"): ProviderProcessSpec {
  const grant = validateGrant(input);
  const tools = grant.executionMode === "read_only" ? "Read,Grep,Glob" : "Read,Edit,Write,Grep,Glob";
  return {
    executable,
    args: [
      "--print", "--verbose", "--output-format", "stream-json", "--input-format", "text",
      "--no-session-persistence", "--disable-slash-commands",
      "--permission-mode", grant.executionMode === "read_only" ? "dontAsk" : "acceptEdits",
      "--tools", tools,
    ],
    cwd: grant.repositoryRoot,
    env: selectedEnvironment("claude-code"),
    stdin: providerPrompt(grant),
    shell: false,
  };
}

function jsonLines(raw: string): Array<Record<string, unknown>> {
  return raw.split(/\r?\n/).flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const parsed = JSON.parse(line) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? [parsed as Record<string, unknown>] : [];
    } catch { return []; }
  });
}

export function parseCodexResult(raw: string): ProviderResult {
  let resultText: string | null = null;
  let sessionId: string | null = null;
  let providerReportedError = false;
  const events = jsonLines(raw);
  for (const event of events) {
    if (event.type === "thread.started" && typeof event.thread_id === "string") sessionId = event.thread_id;
    if (event.type === "error" || event.type === "turn.failed") providerReportedError = true;
    const item = event.item && typeof event.item === "object" ? event.item as Record<string, unknown> : null;
    if (event.type === "item.completed" && item?.type === "agent_message" && typeof item.text === "string") resultText = item.text.slice(0, 100_000);
  }
  return { resultText, sessionId, providerReportedError, usage: extractProviderUsage(events) };
}

export function parseClaudeCodeResult(raw: string): ProviderResult {
  let resultText: string | null = null;
  let sessionId: string | null = null;
  let providerReportedError = false;
  const events = jsonLines(raw);
  for (const event of events) {
    if (typeof event.session_id === "string") sessionId = event.session_id;
    if (event.type === "result") {
      if (typeof event.result === "string") resultText = event.result.slice(0, 100_000);
      providerReportedError = event.is_error === true;
    }
  }
  return { resultText, sessionId, providerReportedError, usage: extractProviderUsage(events) };
}

export interface ProviderProcessOutcome {
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}

export function runProviderProcess(spec: ProviderProcessSpec, timeoutMs: number, signal?: AbortSignal, onSpawn?: () => Promise<void>): Promise<ProviderProcessOutcome> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 86_400_000) throw new Error("Provider timeout is invalid.");
  return new Promise((resolveResult, reject) => {
    const child = spawn(spec.executable, spec.args, { cwd: spec.cwd, env: spec.env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "", stdoutTruncated = false, stderrTruncated = false, timedOut = false, cancelled = false, settled = false;
    const append = (current: string, chunk: Buffer, mark: () => void) => {
      const next = current + chunk.toString("utf8");
      if (Buffer.byteLength(next, "utf8") > MAX_CAPTURE_BYTES) { mark(); return next.slice(-MAX_CAPTURE_BYTES); }
      return next;
    };
    const stop = () => { if (!child.killed) child.kill(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    const onAbort = () => { cancelled = true; stop(); };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { stdout = append(stdout, chunk, () => { stdoutTruncated = true; }); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = append(stderr, chunk, () => { stderrTruncated = true; }); });
    child.once("spawn", () => {
      Promise.resolve(onSpawn?.()).then(() => child.stdin.end(spec.stdin, "utf8")).catch((error) => {
        stop();
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      });
    });
    child.once("error", (error) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); reject(error); });
    child.once("close", (exitCode) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); resolveResult({ exitCode, timedOut, cancelled, stdout, stderr, stdoutTruncated, stderrTruncated }); });
  });
}

type RecordedProviderEvent = { event: "launch" | "acknowledge_process" | "return_result" | "fail_launch" | "fail_provider" | "timeout"; sequence: number; resultText?: string; usage?: ProviderUsage };

export async function executeProviderLaunch(
  input: { provider: "codex" | "claude-code"; grant: ProviderLaunchGrant; firstSequence: number; signal?: AbortSignal },
  deps: {
    recordEvent(event: RecordedProviderEvent): Promise<void>;
    runProcess?: typeof runProviderProcess;
  },
): Promise<{ status: "returned" | "launch_failed" | "provider_failed" | "timed_out" | "cancelled"; result: ProviderResult | null }> {
  let sequence = input.firstSequence;
  let processAcknowledged = false;
  await deps.recordEvent({ event: "launch", sequence: sequence++ });
  const spec = input.provider === "codex" ? buildCodexLaunchSpec(input.grant) : buildClaudeCodeLaunchSpec(input.grant);
  try {
    const outcome = await (deps.runProcess ?? runProviderProcess)(spec, input.grant.maxDurationMs, input.signal, async () => {
      await deps.recordEvent({ event: "acknowledge_process", sequence: sequence++ });
      processAcknowledged = true;
    });
    if (outcome.cancelled) return { status: "cancelled", result: null };
    if (outcome.timedOut) {
      await deps.recordEvent({ event: "timeout", sequence: sequence++ });
      return { status: "timed_out", result: null };
    }
    const parsed = input.provider === "codex" ? parseCodexResult(outcome.stdout) : parseClaudeCodeResult(outcome.stdout);
    if (outcome.exitCode !== 0 || parsed.providerReportedError || !parsed.resultText) {
      await deps.recordEvent({ event: "fail_provider", sequence: sequence++ });
      return { status: "provider_failed", result: parsed };
    }
    const redacted = redactSession(parsed.resultText).redactedText;
    await deps.recordEvent({
      event: "return_result",
      sequence: sequence++,
      resultText: redacted,
      ...(parsed.usage ? { usage: parsed.usage } : {}),
    });
    return { status: "returned", result: { ...parsed, resultText: redacted } };
  } catch {
    await deps.recordEvent({ event: processAcknowledged ? "fail_provider" : "fail_launch", sequence: sequence++ });
    return { status: processAcknowledged ? "provider_failed" : "launch_failed", result: null };
  }
}
