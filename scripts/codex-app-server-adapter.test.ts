import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CodexAppServerAdapter, codexAppServerCommand, type CodexAppServerAdapterOptions } from "@/lib/bridge/codex-app-server-adapter";
import type { AgentSessionHandle, InteractiveProviderEvent } from "@/lib/bridge/interactive-provider-adapter";
import { createLocalStore } from "@/lib/native/local-store";
import { createM9rMcpServer } from "@/lib/native/mcp-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";

const FIXTURE = resolve(import.meta.dirname, "fixtures/fake-codex-app-server.mjs");
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function assignment(extra: Record<string, unknown> = {}) {
  return { missionId: "channel-test", dispatchKey: "test", goal: "test", executionConstraints: {}, ...extra } as never;
}

async function start(options: { deniedFilePatterns?: string[] } & Pick<CodexAppServerAdapterOptions, "promptTimeoutMs" | "permissionTimeoutMs" | "dynamicTools"> = {},stale:boolean|"desktop"=false) {
  const adapter = new CodexAppServerAdapter({ desktop:stale==="desktop",id: "codex-app-server-test", developerInstructions:"fixture policy", command: process.execPath, args: stale?[FIXTURE,stale==="desktop"?"--desktop":"--stale"]:[FIXTURE], promptTimeoutMs: options.promptTimeoutMs, permissionTimeoutMs: options.permissionTimeoutMs, dynamicTools: options.dynamicTools });
  const cwd = mkdtempSync(join(tmpdir(), "codex-adapter-"));
  const server = await adapter.launchServer({ assignment: assignment({ deniedFilePatterns: options.deniedFilePatterns ?? [] }), environment: { workingDirectory: cwd, kind: "disposable" } });
  await adapter.initialize(server);
  const session = await adapter.createSession({ server, assignment: assignment() });
  return { adapter, server, session, cwd, stop: () => adapter.shutdown(server) };
}

async function collect(adapter: CodexAppServerAdapter, session: AgentSessionHandle, prompt: string, onEvent?: (event: InteractiveProviderEvent) => void | Promise<void>) {
  const events: InteractiveProviderEvent[] = [];
  for await (const event of adapter.prompt({ session, text: prompt })) {
    events.push(event);
    await onEvent?.(event);
  }
  return events;
}

const replyText = (events: InteractiveProviderEvent[]) => events.filter((event) => event.type === "provider.reply_text").map((event) => String(event.payload.text)).join("");

for(const mode of ["inherit","explicit","exhaust"])test("catalog rejection "+mode,async()=>{
  const {adapter,session,stop}=await start({},true);
  try{
    const sent:unknown[]=[];
    if(mode==="explicit")await adapter.configureSession({session,model:"gpt-6.1-terra",effort:"low"});
    const events=[];
    for await(const event of adapter.prompt({session,text:mode==="exhaust"?"reject all":"hello",onSubmitted:f=>sent.push([f.model,f.effort])}))events.push(event);
    if(mode==="inherit")assert.equal(replyText(events),"ok");
    else{
      const reason=String(events.find(e=>e.type==="provider.failed")?.payload.reason);
      assert.match(reason,/unavailable/);
      assert.doesNotMatch(reason,/[{}]|model_not/);
    }
    assert.deepEqual(sent,mode==="explicit"?[["gpt-6.1-terra","low"]]:[["gpt-6.1-terra","low"],["gpt-6-luna","low"]]);
  }finally{await stop();}
});

test("desktop chooses accessible Luna over default Astra unless explicitly selected",async()=>{
  const {adapter,session,stop}=await start({},"desktop");
  try{
    assert.deepEqual([session.model,session.effort],["gpt-5.6-luna","low"]);
    await adapter.configureSession({session,model:"gpt-6-astra",effort:"low"});
    assert.equal(session.model,"gpt-6-astra");
  }finally{await stop();}
});
test("live run settings validate the session's model and reasoning catalog", async () => {
  const { adapter, session, stop } = await start();
  try {
    assert.deepEqual(session.availableEfforts?.map(option => option.id), ["low", "high"]);
    assert.deepEqual(session.availableModels?.find(option => option.id === "fake-model")?.efforts?.map(option => option.id), ["low", "high"]);
    await adapter.configureSession({ session, model: "fake-model", effort: "high" });
    await assert.rejects(adapter.configureSession({ session, model: "foreign-model", effort: null }), /not reported/);
    await assert.rejects(adapter.configureSession({ session, model: "fake-model", effort: "invalid" }), /not supported/);
    await adapter.configureSession({ session, model: null, effort: null });
    assert.equal(replyText(await collect(adapter, session, "hello")), "ok");
  } finally { await stop(); }
});

test("an ephemeral thread with developer instructions streams reply text, reports usage, and completes; the thread id is the provider session ref", async () => {
  const { adapter, session, stop } = await start();
  try {
    assert.equal(session.providerSessionRef, "thread-1");
    const events = await collect(adapter, session, "hello");
    assert.equal(replyText(events), "ok");
    const types = events.map((event) => event.type);
    assert.ok(types.includes("provider.usage_updated"));
    assert.equal(types.at(-1), "provider.completed");
    assert.equal(events.at(-1)?.payload.stopReason, "end_turn");
  } finally { await stop(); }
});

test("a failed turn surfaces Codex's own error text, such as a usage limit", async () => {
  const { adapter, session, stop } = await start();
  try {
    const events = await collect(adapter, session, "fail-usage");
    const failed = events.find((event) => event.type === "provider.failed");
    assert.match(String(failed?.payload.reason), /usage limit/);
    assert.equal(events.some((event) => event.type === "provider.completed"), false);
  } finally { await stop(); }
});

test("an approved command sends a plain accept, never accept-for-session", async () => {
  const { adapter, session, stop } = await start();
  try {
    const events = await collect(adapter, session, "approval-command", async (event) => {
      if (event.payload.activityKind === "permission.requested" && event.payload.status === "waiting") {
        await adapter.respondToPermission({ session, requestId: String(event.payload.requestId), approved: true });
      }
    });
    assert.equal(replyText(events), "decision:accept");
    assert.ok(events.some((event) => event.payload.activityKind === "command.started"));
    assert.ok(events.some((event) => event.payload.activityKind === "command.completed" && event.payload.status === "succeeded"));
  } finally { await stop(); }
});

test("a declined command is reported to Codex as decline", async () => {
  const { adapter, session, stop } = await start();
  try {
    const events = await collect(adapter, session, "approval-command", async (event) => {
      if (event.payload.activityKind === "permission.requested" && event.payload.status === "waiting") {
        await adapter.respondToPermission({ session, requestId: String(event.payload.requestId), approved: false });
      }
    });
    assert.equal(replyText(events), "decision:decline");
  } finally { await stop(); }
});

test("an approval nobody answers times out as cancel instead of hanging the turn", async () => {
  const { adapter, session, stop } = await start({ permissionTimeoutMs: 200 });
  try {
    const events = await collect(adapter, session, "approval-command");
    assert.equal(replyText(events), "decision:cancel");
  } finally { await stop(); }
});

test("a file change matching the deny-list is refused without asking a human", async () => {
  const { adapter, session, stop } = await start({ deniedFilePatterns: ["secret/**"] });
  try {
    const events = await collect(adapter, session, "approval-file");
    assert.equal(replyText(events), "decision:decline");
    const denied = events.find((event) => event.payload.activityKind === "permission.requested");
    assert.equal(denied?.payload.status, "failed");
    assert.match(String(denied?.payload.summary), /file-permission policy/);
    assert.equal(events.some((event) => event.payload.status === "waiting"), false);
  } finally { await stop(); }
});

test("a server request M9R does not support is answered with an error, so the turn is not left waiting", async () => {
  const { adapter, session, stop } = await start();
  try {
    const events = await collect(adapter, session, "unknown-request");
    assert.equal(replyText(events), "survived");
  } finally { await stop(); }
});

test("Codex's private tool callback reaches the MCP registry only for the matching provider turn", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-codex-turn-tools-"));
  const store = createLocalStore(root);
  const sessionId = "m9r-owner-test-codex";
  const server = createM9rMcpServer({ store, connectionProvider: "codex", connectionSessionId: sessionId });
  const client = new Client({ name: "m9r-codex-turn-test", version: "1" });
  let stop: (() => Promise<void>) | undefined;
  try {
    await store.issueIdentity("codex", "codex", sessionId);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const tool = (await client.listTools()).tools.find((entry) => entry.name === "m9r_whoami");
    assert.ok(tool);
    const { adapter, session, stop: stopProvider } = await start({
      dynamicTools: [{ name: tool.name, description: tool.description ?? "", inputSchema: tool.inputSchema }],
    });
    stop = stopProvider;
    const invoked: Array<{ threadId: string; turnId: string; prompt: string; signal: AbortSignal }> = [];
    const prompt = async (text: string) => {
      const events: InteractiveProviderEvent[] = [];
      for await (const event of adapter.prompt({ session, text, onToolCall: async ({ threadId, turnId, name, signal }) => {
        assert.equal(name, "m9r_whoami");
        assert.equal(signal.aborted, false);
        invoked.push({ threadId, turnId, prompt: text, signal });
        const result = await client.callTool({ name, arguments: {} }, CallToolResultSchema, { signal });
        return {
          success: !result.isError,
          contentItems: (result.content as Array<{ type: string; text?: string }>).flatMap((item) => item.type === "text" && item.text !== undefined ? [{ type: "inputText" as const, text: item.text }] : []),
        };
      } })) events.push(event);
      return replyText(events);
    };
    const getInvoked = () => [...invoked];
    assert.equal(await prompt("ordinary conversation"), "ok");
    assert.deepEqual(getInvoked(), []);
    assert.equal(await prompt("first dynamic-tool request"), "You are @codex (codex).");
    assert.equal(getInvoked()[0]?.signal.aborted, true);
    assert.equal(await prompt("second dynamic-tool request"), "previous refused:You are @codex (codex).");
    const calls = getInvoked();
    assert.deepEqual(calls.map(call => call.prompt), ["first dynamic-tool request", "second dynamic-tool request"]);
    assert.notEqual(calls[0]?.turnId, calls[1]?.turnId);
    assert.equal(calls[0]?.threadId, calls[1]?.threadId);
    assert.equal(calls[1]?.signal.aborted, true);
    assert.equal(store.snapshot().tasks.length, 0);
  } finally {
    await stop?.();
    await client.close();
    await server.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("cancelTurn uses the native interrupt and the turn ends as cancelled", async () => {
  const { adapter, session, stop } = await start();
  try {
    const turn = collect(adapter, session, "slow");
    await sleep(300);
    await adapter.cancelTurn({ session });
    const events = await turn;
    assert.equal(events.at(-1)?.type, "provider.completed");
    assert.equal(events.at(-1)?.payload.stopReason, "cancelled");
  } finally { await stop(); }
});

test("a completed interrupt cannot close the next persistent turn's event queue", async () => {
  const { adapter, session, stop } = await start();
  try {
    const first = collect(adapter, session, "slow");
    await sleep(300);
    await adapter.cancelTurn({ session });
    await first;

    // Keep the next turn open beyond the force-close budget. Before the fix,
    // the timer from the already-acknowledged interrupt remained armed and
    // closed this new queue ten seconds later.
    const second = collect(adapter, session, "slow");
    await sleep(10_200);
    await adapter.steer({ session, text: "continue" });
    const events = await second;
    assert.equal(replyText(events), "steered:continue");
  } finally { await stop(); }
});

test("steer adds input to the running turn through turn/steer", async () => {
  const { adapter, session, stop } = await start();
  try {
    const turn = collect(adapter, session, "slow");
    await sleep(300);
    await adapter.steer({ session, text: "use tabs" });
    const events = await turn;
    assert.equal(replyText(events), "steered:use tabs");
    await assert.rejects(adapter.steer({ session, text: "too late" }), /no active turn/i);
  } finally { await stop(); }
});

test("a second prompt while one is running is rejected", async () => {
  const { adapter, session, stop } = await start();
  try {
    const turn = collect(adapter, session, "slow");
    await sleep(300);
    await assert.rejects(collect(adapter, session, "another"), /already has an active prompt/);
    await adapter.cancelTurn({ session });
    await turn;
  } finally { await stop(); }
});

test("a server crash mid-turn fails the turn with the real reason and marks the server dead", async () => {
  const { adapter, server, session, stop } = await start();
  try {
    const events = await collect(adapter, session, "crash");
    const failed = events.find((event) => event.type === "provider.failed");
    assert.match(String(failed?.payload.reason), /exited/);
    assert.equal(adapter.getServerHealth(server).state, "dead");
  } finally { await stop(); }
});

test("a turn that never finishes is abandoned at the prompt timeout", async () => {
  const { adapter, session, stop } = await start({ promptTimeoutMs: 300 });
  try {
    const events = await collect(adapter, session, "slow");
    assert.match(String(events.at(-1)?.payload.reason), /did not finish within 300ms/);
  } finally { await stop(); }
});

test("resumeSession compatibility calls start a fresh thread instead of resuming provider history", async () => {
  const { adapter, server, stop } = await start();
  try {
    const resumed = await adapter.resumeSession({ server, providerSessionRef: "thread-abc", assignment: assignment() });
    assert.equal(resumed.providerSessionRef, "thread-2");
    assert.equal(replyText(await collect(adapter, resumed, "hello")), "ok");
  } finally { await stop(); }
});

test("codexAppServerCommand preserves overrides and prefers native argv over the Windows npm shim", () => {
  assert.deepEqual(codexAppServerCommand({ CODEX_PATH: "C:/x/codex.cmd" }, "win32", () => false), { command: "C:/x/codex.cmd", shell: true });
  assert.deepEqual(codexAppServerCommand({ CODEX_PATH: "/opt/codex" }, "linux", () => false), { command: "/opt/codex", shell: false });
  const roaming = "C:/Users/t/AppData/Roaming";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const target = arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
  const native = resolve(roaming, "npm", "node_modules", "@openai", "codex", "node_modules", "@openai", `codex-win32-${arch}`, "vendor", target, "bin", "codex.exe");
  assert.deepEqual(codexAppServerCommand({ APPDATA: roaming }, "win32", path => path === native), { command: native, shell: false });
  const shim = resolve(roaming, "npm", "codex.cmd");
  assert.deepEqual(codexAppServerCommand({ APPDATA: roaming }, "win32", path => path === shim), { command: shim, shell: true });
  assert.deepEqual(codexAppServerCommand({}, "win32", () => false), { command: "codex", shell: true });
  assert.deepEqual(codexAppServerCommand({}, "linux", () => false), { command: "codex", shell: false });
});

test("the default registry uses the persistent Codex app-server unless the legacy ACP escape hatch is explicit", async () => {
  const { createDefaultAcpProviderRegistry } = await import("@/lib/bridge/acp-provider-registry");
  const prior = process.env.M9R_CODEX_LEGACY_ACP;
  try {
    delete process.env.M9R_CODEX_LEGACY_ACP;
    assert.equal(createDefaultAcpProviderRegistry().get("codex-acp")?.constructor.name, "CodexAppServerAdapter");
    process.env.M9R_CODEX_LEGACY_ACP = "1";
    assert.equal(createDefaultAcpProviderRegistry().get("codex-acp")?.constructor.name, "AcpStdioProviderAdapter");
  } finally {
    if (prior === undefined) delete process.env.M9R_CODEX_LEGACY_ACP; else process.env.M9R_CODEX_LEGACY_ACP = prior;
  }
});

// T836, 2026-12-13: the owner's chat showed "...two scores.M9R could select Chrome...".
test("two messages in one turn are separated, and the pieces of one message are not", async () => {
  const { adapter, session, stop } = await start();
  try {
    assert.equal(replyText(await collect(adapter, session, "two-messages")), "I'll hand Claude the two scores.\n\nM9R could select Chrome.");
    assert.equal(replyText(await collect(adapter, session, "two-messages")), "I'll hand Claude the two scores.\n\nM9R could select Chrome.", "a new turn starts clean");
  } finally { await stop(); }
});
