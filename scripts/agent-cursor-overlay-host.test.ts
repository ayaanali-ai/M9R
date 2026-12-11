import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAgentCursorOverlayHost, killOrphanedAgentCursorOverlayHosts, killStaleAgentCursorOverlayHosts } from "../src/lib/native/agent-cursor-overlay-host";
import type { BrokerRuntimeHealthSnapshot } from "../src/lib/native/broker-runtime-health";

// Without this the host's debug log falls back to the real ~/.m9r -- every run of this
// file used to spam the developer's own live cursor-overlay-debug.log with real entries.
const TEST_LOG_ROOT = join(tmpdir(), "m9r-test-agent-cursor-overlay-host");
mkdirSync(TEST_LOG_ROOT, { recursive: true });

function createTestOverlayHost(input: Parameters<typeof createAgentCursorOverlayHost>[0]) {
  return createAgentCursorOverlayHost({ ...input, recentBrokerHealth: () => undefined });
}

class FakeOverlayChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid = 12345;
  readonly commands: Array<Record<string, unknown>> = [];
  exitCode: number | null = null;
  killed = false;
  private readonly ackDelayMs: number;

  constructor(acknowledge: (message: { requestId: number; cmd: string; id?: string }) => boolean = () => true,
    ackDelayMs = 0) {
    super();
    this.ackDelayMs = ackDelayMs;
    this.stdin.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) {
        const message = JSON.parse(line) as { requestId: number; cmd: string; id?: string };
        this.commands.push(message);
        if (acknowledge(message)) setTimeout(() => this.stdout.write(`${JSON.stringify({ event: "ack", requestId: message.requestId,
          ok: true, markerId: message.id, cmd: message.cmd, nativeApplyMs: 3, nativeFrameWaitMs: 9,
          nativePresentMs: 5, nativeTotalMs: 17 })}\n`), this.ackDelayMs);
      }
    });
    this.stdin.on("end", () => {
      this.exitCode = 0;
      queueMicrotask(() => this.emit("exit", 0, null));
    });
    setTimeout(() => this.stdout.write('{"event":"ready"}\n'), 0);
  }

  kill(): boolean {
    this.killed = true;
    this.exitCode = 1;
    queueMicrotask(() => this.emit("exit", 1, null));
    return true;
  }
}

test("serializes acknowledged cursor frames and closes the renderer process on shutdown", async () => {
  let child: FakeOverlayChild | undefined;
  const launch: unknown[][] = [];
  const spawnProcess = ((...args: unknown[]) => {
    launch.push(args);
    child = new FakeOverlayChild();
    return child;
  }) as never;
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "C:\\M9R\\m9r-native-input-host.exe", spawnProcess, pathExists: () => true });

  assert.equal(await host.upsert({ id: "agent-test", label: "Codex", color: [40, 140, 230], x: -1200, y: 80 }), true);
  assert.equal(await host.upsert({ id: "agent-test", label: "Codex", color: [40, 140, 230], x: -1190, y: 95 }), true);
  await host.hide("agent-test");
  await host.close();

  assert.equal(launch.length, 1, "all agents share one renderer process");
  assert.deepEqual(launch[0]!.slice(0, 2), ["C:\\M9R\\m9r-native-input-host.exe", ["--spawn-cursor-overlay"]]);
  assert.equal((launch[0]![2] as { windowsHide?: boolean }).windowsHide, true);
  assert.equal(child?.exitCode, 0, "EOF closes the renderer normally");
  assert.equal(child?.killed, false, "normal shutdown does not require process termination");
});

test("a renderer that was missing at startup is picked up once it shows up, instead of staying off forever", async () => {
  // Regression for a real, recurring cursor-presentation failure: the exe's
  // presence used to be checked once, by the caller, before this host was
  // even built -- a broker that started slightly ahead of an in-progress
  // install got a permanently undefined host for the rest of its life, with
  // every later cursor action failing identically and silently (no spawn
  // attempt at all, so nothing in the overlay's own debug log either) even
  // after the exe was fully in place. Confirmed against the live
  // cursor-overlay-debug.log: several real tasks show many repeated
  // "did not acknowledge" failures in a row with zero matching spawn/
  // ready-timeout/exit entries for that whole window -- consistent with the
  // host never even attempting to start, not with a slow or crashing start.
  const launched: FakeOverlayChild[] = [];
  const spawnProcess = ((..._args: unknown[]) => {
    const child = new FakeOverlayChild();
    launched.push(child);
    return child;
  }) as never;
  let exists = false;
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "M9R-host.exe", spawnProcess, pathExists: () => exists });

  assert.equal(await host.upsert({ id: "agent-test", label: "Codex", color: [40, 140, 230], x: 10, y: 10 }), false,
    "no renderer exists yet, so presentation fails without ever spawning one");
  assert.equal(launched.length, 0, "a missing exe is never attempted");

  exists = true;
  assert.equal(await host.upsert({ id: "agent-test", label: "Codex", color: [40, 140, 230], x: 10, y: 10 }), true,
    "the exact same host picks up the renderer once it exists, without needing a new broker session");
  assert.equal(launched.length, 1);
  await host.close();
});

test("warming starts the transparent renderer once before the first task marker", async () => {
  const launched: FakeOverlayChild[] = [];
  const spawnProcess = ((..._args: unknown[]) => {
    const child = new FakeOverlayChild();
    launched.push(child);
    return child;
  }) as never;
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "M9R-host.exe", spawnProcess, pathExists: () => true });

  assert.equal(await host.warm?.(), true);
  assert.equal(launched.length, 1);
  assert.deepEqual(launched[0]?.commands, [], "warming does not make a marker visible");
  assert.equal(await host.upsert({ id: "agent-test", label: "Codex", color: [40, 140, 230], x: 25, y: 35 }), true);
  assert.equal(launched.length, 1, "the first task reuses the warmed process");
  await host.close();
});

test("A2A bubbles require an acknowledged visible sender and sanitize bounded text", async () => {
  const launched: FakeOverlayChild[] = [];
  const spawnProcess = ((..._args: unknown[]) => {
    const child = new FakeOverlayChild();
    launched.push(child);
    return child;
  }) as never;
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "M9R-host.exe", spawnProcess, pathExists: () => true });

  assert.equal(await host.say({ id: "agent-codex", text: "hello" }), false,
    "an invisible sender cannot produce a free-floating bubble");
  assert.equal(launched.length, 0, "a rejected bubble does not start the renderer");
  const firstFrame = host.upsert({ id: "agent-codex", label: "Codex", color: [40, 140, 230], x: 20, y: 30 });
  const firstBubble = host.say({ id: "agent-codex", text: "  review\nthis\tfirst  " });
  assert.equal(await firstFrame, true);
  assert.equal(await firstBubble, true, "chatter during first presentation waits for the sender acknowledgement");
  assert.deepEqual(launched[0]?.commands.at(-1), {
    cmd: "say", id: "agent-codex", text: "review this first", requestId: 2,
  });
  launched[0]!.kill();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await host.say({ id: "agent-codex", text: "after renderer exit" }), false,
    "a dead renderer cannot acknowledge a bubble for a marker it no longer owns");
  await host.hide("agent-codex");
  assert.equal(await host.say({ id: "agent-codex", text: "after hide" }), false);
  await host.close();
});

test("a timed-out upsert still sends a real hide and cannot speak as a confirmed marker", async () => {
  const child = new FakeOverlayChild(message => message.cmd !== "upsert");
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "fixture.exe", pathExists: () => true, spawnProcess: (() => child) as never });
  try {
    assert.equal(await host.upsert({ id: "uncertain", label: "Codex", x: 10, y: 10, color: [1, 2, 3] }), false);
    assert.equal(await host.say({ id: "uncertain", text: "hello" }), false);
    assert.equal(await host.hide("uncertain"), true);
    assert.deepEqual(child.commands.map(command => command.cmd), ["upsert", "hide"],
      "lost acknowledgement does not prove the renderer never displayed the marker");
  } finally { await host.close(); }
});

test("cursor ACK deadline widens in proportion to recent broker lag", async () => {
  const health: BrokerRuntimeHealthSnapshot = { sampledAt: Date.now(), maxPollGapMs: 2_000, maxTimerDelayMs: 0,
    eventLoopDelayMs: { p95: 100, max: 100 } };
  const child = new FakeOverlayChild(() => false);
  const host = createAgentCursorOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "fixture.exe", pathExists: () => true,
    recentBrokerHealth: () => health, spawnProcess: (() => child) as never });
  try {
    assert.equal(await host.upsert({ id: "health-timeout", label: "Codex", x: 1, y: 1, color: [1, 2, 3] }), false);
    const line = readFileSync(join(TEST_LOG_ROOT, "cursor-overlay-debug.log"), "utf8").trim().split(/\r?\n/)
      .reverse().find(entry => entry.includes('"cmd":"upsert"') && entry.includes("ack-timeout"));
    assert.ok(line, "the timed-out ACK is recorded with its effective deadline");
    const event = JSON.parse(line.slice(line.indexOf("{"))) as { timeoutMs?: number };
    assert.equal(event.timeoutMs, 990, "100 ms measured event-loop lag widens the 900 ms base by 10%");
  } finally { await host.close(); }
});

test("slow cursor ACK diagnostics separate native rendering from host delivery and include marker identity", async () => {
  const health: BrokerRuntimeHealthSnapshot = { sampledAt: Date.now(), maxPollGapMs: 1_200, maxTimerDelayMs: 350,
    eventLoopDelayMs: { p95: 80, max: 380 } };
  const child = new FakeOverlayChild(() => true, 275);
  const host = createAgentCursorOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "fixture.exe", pathExists: () => true,
    recentBrokerHealth: () => health, spawnProcess: (() => child) as never });
  try {
    assert.equal(await host.upsert({ id: "slow-marker", label: "Agent", x: 1, y: 1, color: [1, 2, 3] }), true);
    const line = readFileSync(join(TEST_LOG_ROOT, "cursor-overlay-debug.log"), "utf8").trim().split(/\r?\n/)
      .reverse().find(entry => entry.includes('"markerId":"slow-marker"') && entry.includes("ack-slow-or-rejected"));
    assert.ok(line, "slow ACK has a marker-correlated diagnostic");
    const event = JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>;
    assert.equal(event.cmd, "upsert");
    assert.equal(event.nativeApplyMs, 3);
    assert.equal(event.nativeFrameWaitMs, 9);
    assert.equal(event.nativePresentMs, 5);
    assert.equal(event.nativeTotalMs, 17);
    assert.ok(Number(event.transportAndHostMs) >= 200, "non-native latency is separated from native frame time");
    assert.deepEqual(event.brokerHealth, health);
  } finally { await host.close(); }
});

test("an exited cursor renderer only fails requests that were sent to that renderer", async () => {
  const oldChild = new FakeOverlayChild(() => false);
  oldChild.kill = () => { oldChild.killed = true; oldChild.exitCode = 1; return true; };
  const newChild = new FakeOverlayChild(() => false);
  const children = [oldChild, newChild];
  const host = createAgentCursorOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "fixture.exe", pathExists: () => true,
    spawnProcess: (() => children.shift()!) as never });
  try {
    const placing = host.upsert({ id: "agent-b", label: "Agent B", x: 5, y: 6, color: [1, 2, 3] });
    await new Promise<void>((resolve) => setImmediate(resolve));
    oldChild.emit("error", new Error("force startup retry"));
    for (let attempt = 0; attempt < 20 && newChild.commands.length === 0; attempt += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(newChild.commands.length, 1, "the replacement renderer owns the queued marker command");
    oldChild.emit("exit", 1, null);
    const command = newChild.commands[0]!;
    newChild.stdout.write(`${JSON.stringify({ event: "ack", requestId: command.requestId, ok: true, markerId: command.id, cmd: command.cmd })}\n`);
    assert.equal(await placing, true, "a late exit from the old renderer cannot fail the replacement renderer's request");
  } finally { await host.close(); }
});

test("hide during initial startup follows its upsert instead of preceding it", async () => {
  const child = new FakeOverlayChild();
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "fixture.exe", pathExists: () => true, spawnProcess: (() => child) as never });
  try {
    const placing = host.upsert({ id: "startup", label: "Codex", x: 10, y: 10, color: [1, 2, 3] });
    const hiding = host.hide("startup");
    assert.equal(await placing, true);
    assert.equal(await hiding, true);
    assert.deepEqual(child.commands.map(command => command.cmd), ["upsert", "hide"]);
  } finally { await host.close(); }
});

test("shutdown while an initial marker is queued finishes without respawning it", async () => {
  const launched: FakeOverlayChild[] = [];
  const host = createTestOverlayHost({ logRoot: TEST_LOG_ROOT, executablePath: "fixture.exe", pathExists: () => true,
    spawnProcess: (() => { const child = new FakeOverlayChild(); launched.push(child); return child; }) as never });
  const placing = host.upsert({ id: "shutdown", label: "Codex", x: 10, y: 10, color: [1, 2, 3] });
  await host.close();
  await placing;
  assert.ok(launched.every(child => child.exitCode !== null));
});

test("cursor-helper sweeps target an exact process instance and are no-ops off Windows", async () => {
  const calls: Array<{ command: string; args: readonly string[] }> = [];
  const fakeRun = async (command: string, args: readonly string[]) => { calls.push({ command, args }); return { stdout: "", timedOut: false }; };
  const expectedPath = "C:\\M9R-TEST-NONEXISTENT\\m9r-native-input-host.exe";
  const originalPlatform = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "win32" });
    await killStaleAgentCursorOverlayHosts(expectedPath, fakeRun);
    await killOrphanedAgentCursorOverlayHosts(expectedPath, fakeRun);
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.command, "powershell.exe");
      assert.equal(call.args[0], "-NoProfile");
      const script = call.args.at(-1) ?? "";
      assert.match(script, /m9r-native-input-host\.exe/);
      assert.match(script, /ExecutablePath/);
      assert.match(script, /CreationDate/);
      assert.match(script, /CommandLine/);
      assert.match(script, /\$ErrorActionPreference = 'Stop'/,
        "failed process-table queries must never be interpreted as proof that a parent exited");
      // The orphan check must terminate only when the parent is gone (or was
      // replaced by an unrelated, newer process) -- never when a live parent
      // older than the child is still running. Getting this backwards killed
      // the live renderer out from under in-progress tasks every ~5 minutes.
      assert.match(script, /if \(\$parent\) \{[\s\S]*?if \(\$parentCreated -lt \$created\) \{ continue \}[\s\S]*?\}/,
        "a live parent that predates the child must be skipped, not treated as an orphan");
      assert.doesNotMatch(script, /if \(-not \$parent\) \{ continue \}/,
        "a missing parent is the orphan case and must not be skipped");
      assert.match(script, /\$parentRecheck[\s\S]*?if \(\$parentRecheckCreated -lt \$created\) \{ continue \}/,
        "the parent must be re-checked immediately before terminating, to avoid acting on a stale read");
      assert.match(script, /catch \{ continue \}/, "per-process query failures skip termination");
      assert.doesNotMatch(script, /SilentlyContinue/);
      assert.match(script, /--spawn-cursor-overlay/);
      assert.match(script, /Invoke-CimMethod -InputObject \$current -MethodName Terminate/);
      assert.doesNotMatch(script, /\$current\.Terminate/);
      assert.equal(script.match(/Get-CimInstance Win32_Process -Filter "ProcessId = \$parentPid"/g)?.length, 2,
        "the parent must be checked before and immediately before terminating the same PID");
      assert.ok(script.includes(expectedPath));
      assert.doesNotMatch(script, /taskkill/i);
    }
    calls.length = 0;
    Object.defineProperty(process, "platform", { value: "linux" });
    await killStaleAgentCursorOverlayHosts(expectedPath, fakeRun);
    await killOrphanedAgentCursorOverlayHosts(expectedPath, fakeRun);
    assert.deepEqual(calls, [], "never runs off Windows -- the host itself only exists there");
  } finally {
    Object.defineProperty(process, "platform", { value: originalPlatform });
  }
});
