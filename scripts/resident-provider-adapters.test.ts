import assert from "node:assert/strict";
import test from "node:test";

import {
  buildClaudeCodeLaunchSpec,
  buildCodexLaunchSpec,
  executeProviderLaunch,
  parseClaudeCodeResult,
  parseCodexResult,
  runProviderProcess,
} from "@/lib/resident-provider-adapters";

const grant = {
  grantId: "grant-provider-123",
  repositoryRoot: process.cwd(),
  task: "Inspect the resident adapter and return a concise finding.",
  allowedPaths: ["src/lib/resident-provider-adapters.ts"],
  prohibitedPaths: [".env*", ".oathlock/local.json"],
  maxDurationMs: 30_000,
  executionMode: "read_only" as const,
};

test("Codex launch uses stdin, JSONL, an ephemeral session, and a bounded sandbox", () => {
  const spec = buildCodexLaunchSpec(grant);
  const commandOffset = process.platform === "win32" && process.env.APPDATA ? 1 : 0;
  assert.equal(spec.executable, commandOffset ? process.execPath : "codex");
  assert.equal(spec.args[commandOffset], "exec");
  assert.ok(spec.args.includes("--ignore-user-config"));
  assert.ok(spec.args.includes("mcp_servers={}"));
  assert.ok(spec.args.includes("--json"));
  assert.ok(spec.args.includes("--ephemeral"));
  assert.ok(spec.args.includes("read-only"));
  assert.equal(spec.args.at(-1), "-");
  assert.doesNotMatch(spec.args.join(" "), /Inspect the resident adapter/);
  assert.match(spec.stdin, /grant-provider-123/);
  assert.match(spec.stdin, /\.oathlock\/local\.json/);
  assert.equal(spec.shell, false);
});

test("Windows Codex launch avoids the non-executable npm cmd shim without enabling a shell", () => {
  const spec = buildCodexLaunchSpec(grant);
  assert.equal(spec.shell, false);
  if (process.platform === "win32" && process.env.APPDATA) {
    assert.equal(spec.executable, process.execPath);
    assert.match(spec.args[0], /@openai[\\/]codex[\\/]bin[\\/]codex\.js$/);
  }
});

test("Claude Code launch is noninteractive, structured, read-only, and does not bypass permissions", () => {
  const spec = buildClaudeCodeLaunchSpec(grant);
  assert.equal(spec.executable, "claude");
  assert.ok(spec.args.includes("--print"));
  assert.ok(spec.args.includes("stream-json"));
  assert.ok(spec.args.includes("--verbose"), "Claude requires --verbose with --print stream-json");
  assert.ok(spec.args.includes("--no-session-persistence"));
  assert.ok(spec.args.includes("--disable-slash-commands"));
  assert.ok(spec.args.includes("Read,Grep,Glob"));
  assert.ok(!spec.args.includes("--dangerously-skip-permissions"));
  assert.doesNotMatch(spec.args.join(" "), /Inspect the resident adapter/);
  assert.equal(spec.shell, false);
});

test("write mode remains repository-sandboxed and never enables dangerous bypass flags", () => {
  const codex = buildCodexLaunchSpec({ ...grant, executionMode: "workspace_write" });
  assert.ok(codex.args.includes("workspace-write"));
  assert.ok(!codex.args.includes("--dangerously-bypass-approvals-and-sandbox"));

  const claude = buildClaudeCodeLaunchSpec({ ...grant, executionMode: "workspace_write" });
  assert.ok(claude.args.includes("acceptEdits"));
  assert.ok(claude.args.includes("Read,Edit,Write,Grep,Glob"));
  assert.ok(!claude.args.some((arg) => /Bash/.test(arg)));
});

test("provider parsers return retained result text without trusting claimed lifecycle state", () => {
  const codex = parseCodexResult([
    JSON.stringify({ type: "thread.started", thread_id: "thread-1" }),
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Codex finding" } }),
  ].join("\n"));
  assert.equal(codex.resultText, "Codex finding");
  assert.equal(codex.sessionId, "thread-1");

  const claude = parseClaudeCodeResult([
    JSON.stringify({ type: "system", session_id: "session-1" }),
    JSON.stringify({ type: "result", result: "Claude finding", is_error: false }),
  ].join("\n"));
  assert.equal(claude.resultText, "Claude finding");
  assert.equal(claude.sessionId, "session-1");
});

test("provider parsers extract usage/cost when the CLI's own JSON events report it", () => {
  const codex = parseCodexResult([
    JSON.stringify({ type: "thread.started", thread_id: "thread-1" }),
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Codex finding" } }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 120, output_tokens: 40 } }),
  ].join("\n"));
  assert.deepEqual(codex.usage, { inputTokens: 120, outputTokens: 40, totalTokens: 160, costUsd: null });

  const claude = parseClaudeCodeResult([
    JSON.stringify({ type: "system", session_id: "session-1" }),
    JSON.stringify({ type: "result", result: "Claude finding", is_error: false, usage: { input_tokens: 300, output_tokens: 90 }, total_cost_usd: 0.0234 }),
  ].join("\n"));
  assert.deepEqual(claude.usage, { inputTokens: 300, outputTokens: 90, totalTokens: 390, costUsd: 0.0234 });
});

test("provider parsers report usage as null (not zero) when the CLI never reported it", () => {
  const codex = parseCodexResult(JSON.stringify({ type: "thread.started", thread_id: "thread-1" }));
  assert.equal(codex.usage, null);
});

test("process runner writes the prompt through stdin and captures a real bounded process result", async () => {
  const program = "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>process.stdout.write(JSON.stringify({type:'result',result:s.trim(),is_error:false})+'\\n'))";
  const result = await runProviderProcess({
    executable: process.execPath,
    args: ["-e", program],
    cwd: process.cwd(),
    env: { NODE_ENV: "test", PATH: process.env.PATH },
    stdin: "fixture prompt",
    shell: false,
  }, 5_000);
  assert.equal(result.exitCode, 0);
  assert.equal(result.timedOut, false);
  assert.match(result.stdout, /fixture prompt/);
  assert.equal(result.stdoutTruncated, false);
});

test("provider execution records launch, process acknowledgement, and result in causal order", async () => {
  const events: Array<{ event: string; sequence: number; resultText?: string }> = [];
  const outcome = await executeProviderLaunch({ provider: "codex", grant, firstSequence: 10 }, {
    recordEvent: async (event) => { events.push(event); },
    runProcess: async (_spec, _timeout, _signal, onSpawn) => {
      await onSpawn?.();
      return { exitCode: 0, timedOut: false, cancelled: false, stdout: JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "bounded result" } }), stderr: "", stdoutTruncated: false, stderrTruncated: false };
    },
  });
  assert.equal(outcome.status, "returned");
  assert.deepEqual(events.map((event) => [event.event, event.sequence]), [["launch", 10], ["acknowledge_process", 11], ["return_result", 12]]);
  assert.equal(events[2].resultText, "bounded result");
});

test("provider execution records launch failure without fabricating a working acknowledgement", async () => {
  const events: string[] = [];
  const outcome = await executeProviderLaunch({ provider: "claude-code", grant, firstSequence: 2 }, {
    recordEvent: async (event) => { events.push(event.event); },
    runProcess: async () => { throw new Error("spawn failed"); },
  });
  assert.equal(outcome.status, "launch_failed");
  assert.deepEqual(events, ["launch", "fail_launch"]);
});

test("a failure after process acknowledgement is retained as provider failure", async () => {
  const events: string[] = [];
  const outcome = await executeProviderLaunch({ provider: "codex", grant, firstSequence: 20 }, {
    recordEvent: async (event) => { events.push(event.event); },
    runProcess: async (_spec, _timeout, _signal, onSpawn) => {
      await onSpawn?.();
      throw new Error("process transport failed after spawn");
    },
  });
  assert.equal(outcome.status, "provider_failed");
  assert.deepEqual(events, ["launch", "acknowledge_process", "fail_provider"]);
});
