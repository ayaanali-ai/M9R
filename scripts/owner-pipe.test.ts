import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
import { requestOwnerPipe, startOwnerPipe } from "@/lib/native/owner-pipe";
import { ownerKeyPath, ownerPipePath } from "@/lib/native/web-broker-paths";
import { runNativeCommand, type NativeIo } from "@/lib/native/native-commands";
import { createWebUiBridge, type WebUiBridge } from "@/lib/native/web-ui-bridge";
import { createWebAuthority } from "@/lib/native/web-authority-core";
import { startWebBroker } from "@/lib/native/web-broker-server";
import { createWebBrokerClient } from "@/lib/native/web-broker-client";

test("additional socket data cannot dispatch an in-flight pipe request twice", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-once-"));
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const path = ownerPipePath(root);
  const server = await startOwnerPipe({ path, handle: async () => { calls += 1; await gate; return { ok: true }; } });
  const socket = connect(path);
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
    socket.write(JSON.stringify({ method: "POST", path: "/web/stage/action" }) + "\n");
    await new Promise((resolve) => setTimeout(resolve, 30));
    socket.write("extra data\n");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(calls, 1);
    release();
    const reply = await new Promise<string>((resolve, reject) => { socket.once("data", (data) => resolve(data.toString())); socket.once("error", reject); });
    assert.equal(JSON.parse(reply).ok, true);
  } finally { release(); socket.destroy(); await new Promise<void>((resolve) => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});

test("requestOwnerPipe retries a transient connect failure instead of failing the request", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-retry-"));
  const path = ownerPipePath(root);
  // No server is listening yet when the request starts, so the first connect
  // attempt(s) fail the way transient named-pipe-instance contention does
  // (ECONNREFUSED/ENOENT before "connect" ever fires). Starting the server
  // shortly after, inside the retry backoff window, proves the retry -- not
  // just luck -- is what lets the request still succeed.
  const serverStarted = new Promise<void>((resolve) => {
    setTimeout(async () => {
      const server = await startOwnerPipe({ path, handle: async () => ({ ok: true }) });
      servers.push(server);
      resolve();
    }, 70);
  });
  const servers: Array<{ close(cb: () => void): void }> = [];
  try {
    const [result] = await Promise.all([
      requestOwnerPipe<{ ok: boolean }>(path, { method: "POST", path: "/web/ping" }),
      serverStarted,
    ]);
    assert.equal(result?.ok, true, "a connect failure before the server starts must not fail the whole request when a retry can still succeed");
  } finally {
    for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

test("requestOwnerPipe gives up and returns null after exhausting retries, not hanging forever", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-no-server-"));
  const path = ownerPipePath(root);
  try {
    const startedAt = Date.now();
    const result = await requestOwnerPipe<{ ok: boolean }>(path, { method: "POST", path: "/web/ping" }, 500);
    assert.equal(result, null);
    assert.ok(Date.now() - startedAt < 2000, "bounded retries must resolve quickly, not hang");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("owner pipe reuses one connection for sequential broker requests", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-persistent-"));
  let calls = 0;
  const path = ownerPipePath(root);
  const server = await startOwnerPipe({ path, handle: () => ({ ok: true, sequence: ++calls }) });
  const socket = connect(path);
  const lines = createInterface({ input: socket });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
    socket.write(JSON.stringify({ method: "GET", path: "/web/one" }) + "\n");
    assert.equal(JSON.parse((await iterator.next()).value!).sequence, 1);
    socket.write(JSON.stringify({ method: "GET", path: "/web/two" }) + "\n");
    assert.equal(JSON.parse((await iterator.next()).value!).sequence, 2);
    assert.equal(calls, 2);
  } finally { lines.close(); socket.destroy(); await new Promise<void>((resolve) => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});

test("broker pushes desktop pill state over the authenticated owner pipe", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-pill-push-"));
  const key = "push-test-owner-key-012345678901234567890123";
  const ui = createWebUiBridge();
  const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), ui });
  const socket = connect(ownerPipePath(root));
  const lines = createInterface({ input: socket });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
    socket.write(JSON.stringify({ method: "GET", path: "/web/ui/state", ownerKey: key }) + "\n");
    const initial = JSON.parse((await iterator.next()).value!) as { ok: boolean; state?: { desktopPill?: boolean } };
    assert.equal(initial.ok, true);
    assert.equal(initial.state?.desktopPill, undefined);
    const update = iterator.next();
    ui.setDesktopPill(true);
    const pushed = JSON.parse((await update).value!) as { ok: boolean; state?: { desktopPill?: boolean } };
    assert.equal(pushed.ok, true);
    assert.equal(pushed.state?.desktopPill, true);
  } finally { lines.close(); socket.destroy(); await broker.close(); rmSync(root, { recursive: true, force: true }); }
});

test("broker shutdown closes persistent pill state subscriptions", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-close-push-"));
  const key = "close-test-owner-key-012345678901234567890123";
  const ui = createWebUiBridge();
  const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), ui });
  const socket = connect(ownerPipePath(root));
  const lines = createInterface({ input: socket });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
    socket.write(`${JSON.stringify({ method: "GET", path: "/web/ui/state", ownerKey: key })}\n`);
    assert.equal(JSON.parse((await iterator.next()).value!).ok, true);
    await Promise.race([
      broker.close(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("broker close waited on a persistent pill subscription")), 1_000)),
    ]);
  } finally { lines.close(); socket.destroy(); await broker.close(); rmSync(root, { recursive: true, force: true }); }
});

test("persistent owner-pipe pill acknowledgements stay below 25ms p95", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pipe-ack-bench-"));
  const key = "ack-test-owner-key-012345678901234567890123";
  const ui = createWebUiBridge();
  const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), ui });
  const socket = connect(ownerPipePath(root));
  const lines = createInterface({ input: socket });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
    const samples: number[] = [];
    for (let index = 0; index < 100; index += 1) {
      const started = performance.now();
      socket.write(`${JSON.stringify({ method: "POST", path: "/web/ui/approve", body: { id: `unknown-${index}` }, ownerKey: key })}\n`);
      const line = (await iterator.next()).value;
      assert.ok(line, "owner pipe should acknowledge each pill action");
      assert.equal(JSON.parse(line).ok, true);
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    const p95Ms = samples[Math.ceil(samples.length * 0.95) - 1];
    process.stdout.write(`PILL_ACK_P95_MS=${p95Ms.toFixed(2)} samples=${samples.length}\n`);
    assert.ok(p95Ms < 25, `pill owner-pipe ACK p95 was ${p95Ms.toFixed(2)}ms`);
  } finally { lines.close(); socket.destroy(); await broker.close(); rmSync(root, { recursive: true, force: true }); }
});

test("desktop IPC uses session authorization without reading the owner key or using HTTP", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-desktop-ipc-"));
  let actions = 0;
  const broker = await startWebBroker({ key: "k".repeat(32), port: 0, ownerPipePath: ownerPipePath(root), taskStages: {
    prepare: async (token) => {
      if (token !== "fixture-session") throw new Error("Session rejected");
      await new Promise((resolve) => setTimeout(resolve, 2100));
      return { ready: true };
    },
    act: async (token, _task, _action, _mode, operationId) => {
      if (token !== "fixture-session") throw new Error("Session rejected");
      actions += 1;
      return { operationId, capture: { dataUrl: "A".repeat(100_000) } };
    },
  } });
  try {
    const client = createWebBrokerClient({ keyPath: join(root, "unreadable-key"), ownerPipePath: ownerPipePath(root),
      fetchImpl: async () => { throw new Error("HTTP must not run"); } });
    assert.equal((await client.prepareTaskStage!("fixture-session", "T1" )).ok, true, "desktop requests outlive the ordinary two-second pipe deadline");
    const captured = await client.taskStageAction!("fixture-session", "T1", { kind: "capture" });
    assert.equal((captured.result as { capture: { dataUrl: string } }).capture.dataUrl.length, 100_000);
    assert.equal((await client.taskStageAction!("bad-session", "T1", { kind: "capture" })).ok, false);
    assert.equal(actions, 1);
    assert.equal((await client.taskStageAction!("fixture-session", "T1", { kind: "click", x: 1, y: 2 })).ok, false, "mutating inputs still require receipts");
    assert.equal(actions, 1);
    assert.equal((await requestOwnerPipe<{ ok: boolean }>(ownerPipePath(root), { method: "POST", path: "/web/approve", body: {} }))?.ok, false);
  } finally { await broker.close(); rmSync(root, { recursive: true, force: true }); }
});

async function http(port: number, key: string, path: string, method = "GET", body?: unknown): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers: { "x-m9r-key": key, ...(body === undefined ? {} : { "content-type": "application/json" }) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    req.on("error", reject);
    if (body === undefined) req.end(); else req.end(JSON.stringify(body));
  });
}

test("owner mutations require the protected owner credential over HTTP or the local pipe", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-pipe-"));
  const authority = createWebAuthority({ ownerId: "alice" });
  try {
    const key = "k".repeat(32);
    const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), authority });
    try {
      assert.equal((await http(broker.port, key, "/web/mode", "POST", { mode: "hands-off" })).status, 200);
      const mode = await requestOwnerPipe<{ ok: boolean; error?: string }>(ownerPipePath(root), { method: "POST", path: "/web/mode", body: { mode: "watch" } });
      assert.equal(mode?.ok, false, "a raw local pipe call must not change the room mode");
      const authorized = await requestOwnerPipe<{ ok: boolean }>(ownerPipePath(root), { method: "POST", path: "/web/mode", body: { mode: "watch" }, ownerKey: key });
      assert.equal(authorized?.ok, true, "the protected owner credential authorizes local controls without loopback HTTP");
      const wrongKey = await requestOwnerPipe<{ ok: boolean }>(ownerPipePath(root), { method: "POST", path: "/web/mode", body: { mode: "hands-off" }, ownerKey: "wrong-key" });
      assert.equal(wrongKey?.ok, false);

      const requested = authority.requestGrant({ grantee: { owner: "bob", agent: "codex" }, origin: "https://example.test", actions: ["read"] });
      assert.equal(requested.ok, true);
      assert.equal((await http(broker.port, key, "/web/approve", "POST", { id: requested.ok ? requested.request.id : "" })).status, 200);
      const approved = await requestOwnerPipe<{ ok: boolean; error?: string }>(ownerPipePath(root), {
        method: "POST", path: "/web/approve", body: { id: requested.ok ? requested.request.id : "" },
      });
      assert.equal(approved?.ok, false, "a raw local pipe call must not approve web access");
    } finally {
      await broker.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("AWARE membership and disclosure mutations require the authenticated owner channel, not a raw pipe call", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-pipe-aware-"));
  try {
    const key = "k".repeat(32);
    const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), ownerId: "alice" });
    try {
      const directInvite = await requestOwnerPipe<{ ok: boolean }>(ownerPipePath(root), {
        method: "POST", path: "/web/aware/members/invite", body: { agent: "codex" },
      });
      assert.equal(directInvite?.ok, false, "a process that can open the local pipe must not become the human approver by impersonating the CLI");

      const directProtocolMutation = await requestOwnerPipe<{ ok: boolean }>(ownerPipePath(root), {
        method: "POST", path: "/web/protocol", body: { message_type: "membership" },
      });
      assert.equal(directProtocolMutation?.ok, false, "the generic protocol route must not remain a pipe bypass for owner decisions");

      const authenticatedInvite = await http(broker.port, key, "/web/aware/members/invite", "POST", { agent: "codex" });
      assert.equal(authenticatedInvite.status, 200, "the confirmed owner CLI's broker-key request remains functional");
      const members = await http(broker.port, key, "/web/aware/members");
      assert.equal((members.body as { members: Array<{ principalId: string }> }).members.some((member) => member.principalId === "agent:alice/codex"), true);
    } finally {
      await broker.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the pill CLI authenticates all owner mutations without putting the credential into UI messages or output", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pill-owner-key-"));
  const key = "owner-test-secret".repeat(3);
  const messages: unknown[] = [], output: string[] = [];
  const ui = { attachBroker: () => undefined, onActivity: () => undefined,
    handleExtensionMessage: (message: unknown) => { messages.push(message); return true; } } as unknown as WebUiBridge;
  const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), ui });
  const io: NativeIo = { homeDir: root, env: { M9R_HOME: root }, out: line => output.push(line), err: line => output.push(line) };
  try {
    assert.equal(await runNativeCommand("pill-send", ["hello"], io), 1, "missing credentials fail before dispatch");
    assert.equal(messages.length, 0);
    writeFileSync(ownerKeyPath(root), key);
    for (const [command, args] of [["pill-send", ["hello"]], ["pill-decide", ["approval-1", "allow"]],
      ["pill-note", ["a useful note"]], ["pill-model", ["codex", "reported-model"]], ["pill-work-mode", ["working"]]] as const) {
      assert.equal(await runNativeCommand(command, [...args], io), 0, command);
    }
    assert.equal(messages.length, 5);
    assert.doesNotMatch(JSON.stringify({ messages, output }), /owner-test-secret/);
    writeFileSync(ownerKeyPath(root), "wrong-key");
    assert.equal(await runNativeCommand("pill-send", ["must not dispatch"], io), 1);
    assert.equal(messages.length, 5);
  } finally { await broker.close(); rmSync(root, { recursive: true, force: true }); }
});

test("latency diagnostics are readable through the local owner pipe and not the public HTTP route", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-owner-pipe-latency-"));
  const key = "k".repeat(32);
  const authority = createWebAuthority({ ownerId: "alice" });
  const broker = await startWebBroker({ ownerKey:key,key:"agent".repeat(8), port: 0, ownerPipePath: ownerPipePath(root), authority });
  try {
    const local = await requestOwnerPipe<{ ok: boolean; summary?: { sampleCount: number; phases: Record<string, unknown> } }>(ownerPipePath(root), {
      method: "GET", path: "/web/diagnostics/latency",
    });
    assert.equal(local?.ok, true);
    assert.equal(typeof local?.summary?.sampleCount, "number");
    assert.equal(typeof local?.summary?.phases, "object");
    const publicResponse = await http(broker.port, key, "/web/diagnostics/latency");
    assert.equal(publicResponse.status, 404, "latency summaries never become a public broker endpoint");
    assert.doesNotMatch(JSON.stringify(publicResponse.body), /\"summary\"\s*:/, "the public response must not contain the owner-only latency summary");
  } finally {
    await broker.close();
    rmSync(root, { recursive: true, force: true });
  }
});
