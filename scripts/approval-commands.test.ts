import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { spawn } from "node:child_process";
import {
  runAllow, runDecision, runLink, runPurgeStaleApprovals, runReconnectProvider, runRevoke, runRules, runSessions,
  runSessionsJson, runTaskLog, runTasks, runUnlink, type ApprovalIo,
} from "@/lib/native/approval-commands";
import { createLocalStore } from "@/lib/native/local-store";

function humanIo() {
  const out: string[] = [];
  const err: string[] = [];
  const io: ApprovalIo = { env: {}, out: (line) => out.push(line), err: (line) => err.push(line), confirm: async () => true };
  return { io, out, err };
}

async function seededRoot(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "m9r-approval-commands-"));
  const store = createLocalStore(root);
  try {
    await store.addTask({ from: "claude", to: "codex", goal: "A task that needs the owner", origin: "agent_initiated", idempotencyKey: "seed-1" });
    await store.setApproval("T1", "pending");
    await store.registerEndpoint({ provider: "codex", sessionId: "session-1", cwd: root });
    await store.setLink({ handle: "codex", sessionId: "session-1" }, { handle: "claude", sessionId: "session-2" }, "picked");
    await store.addRule({ from: "claude", to: "codex", ttlMs: 60_000 });
  } finally { store.close(); }
  return root;
}

/** Removable on the first try, with no force and no retries, means no SQLite handle is still open (EPERM otherwise). */
function assertRemovable(root: string, command: string): void {
  let failure: NodeJS.ErrnoException | undefined;
  try { rmSync(root, { recursive: true, force: false, maxRetries: 0 }); } catch (error) { failure = error as NodeJS.ErrnoException; }
  assert.equal(failure, undefined, `${command} left a LocalStore open: ${failure?.code} ${failure?.message}`);
}

const COMMANDS: Array<[string, (io: ApprovalIo, root: string) => Promise<unknown> | unknown]> = [
  ["runPurgeStaleApprovals", (io, root) => runPurgeStaleApprovals(io, root, false)],
  ["runTasks", (io, root) => runTasks(io, root)],
  ["runTaskLog", (io, root) => runTaskLog(io, root, "T1")],
  ["runDecision", (io, root) => runDecision(io, root, "denied", "T1", true)],
  ["runAllow", (io, root) => runAllow(io, root, "@codex", "@claude", "30m")],
  ["runSessions", (io, root) => runSessions(io, root, "codex")],
  ["runSessionsJson", (io, root) => runSessionsJson(io, root, "codex")],
  ["runLink", (io, root) => runLink(io, root, "@codex", "session-3", "@claude", "session-4")],
  ["runUnlink", (io, root) => runUnlink(io, root, "L1")],
  ["runRules", (io, root) => runRules(io, root)],
  ["runRevoke", (io, root) => runRevoke(io, root, "R1")],
];

for (const [name, run] of COMMANDS) {
  test(`${name} closes its LocalStore, so the state directory is removable immediately afterwards`, async () => {
    const root = await seededRoot();
    const { io } = humanIo();
    try { await run(io, root); } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
    assertRemovable(root, name);
  });
}

test("runTasks lists a pending approval that is older than the 20 most recent tasks", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-approval-older-"));
  const store = createLocalStore(root);
  try {
    const first = await store.addTask({ from: "claude", to: "codex", goal: "The OLD request still waiting", origin: "agent_initiated", idempotencyKey: "old" });
    await store.setApproval(first.task.id, "pending");
    for (let index = 0; index < 25; index++) {
      await store.addTask({ from: "you", to: "codex", goal: `Newer task ${index}`, origin: "human_typed", idempotencyKey: `new-${index}` });
    }
  } finally { store.close(); }
  const { io, out } = humanIo();
  try {
    assert.equal(await runTasks(io, root), 0);
    assert.ok(out.some((line) => /The OLD request still waiting/.test(line)), `the old pending task is shown: ${out.join(" | ")}`);
    assert.ok(out.some((line) => /1 waiting for you/.test(line)), "the waiting count covers every task, not just the last 20");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("runDecision does not overwrite a task that was denied while the confirmation prompt was open", async () => {
  const root = await seededRoot();
  const { io, out } = humanIo();
  const other = createLocalStore(root);
  try {
    io.confirm = async () => { await other.setApproval("T1", "denied"); return true; };
    const code = await runDecision(io, root, "approved", "T1", false);
    assert.equal(code, 1, "the stale approval is refused");
    assert.ok(out.some((line) => /no longer waiting for approval/.test(line)), out.join(" | "));
    assert.equal(other.getTask("T1")?.approval, "denied", "the owner's earlier denial stands");
  } finally {
    other.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("runDecision prints a delivery outcome for a Codex task it cannot push, instead of staying silent", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-approval-delivery-"));
  const store = createLocalStore(root);
  try {
    const { task } = await store.addTask({ from: "claude", to: "codex", goal: "Deliver me", origin: "agent_initiated", idempotencyKey: "deliver-1" });
    await store.setApproval(task.id, "pending");
  } finally { store.close(); }
  const { io, out } = humanIo();
  // No Codex session exists, so delivery cannot queue; whatever the outcome, the owner is told what happened.
  io.codexDeps = { resolveCodex: () => null, runCodex: async () => ({ code: 0, stderr: "" }), readRolloutTail: () => null } as never;
  try {
    assert.equal(await runDecision(io, root, "approved", "T1", true), 0);
    assert.ok(out.some((line) => /Approved T1\./.test(line)));
    assert.ok(out.some((line) => /^Could not push it now|^Approved, but/.test(line)), `a delivery outcome line is printed: ${out.join(" | ")}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { unref(): void };
  child.unref = () => undefined;
  return child;
}
const fakeSpawn = (child: ReturnType<typeof fakeChild>, onCall?: (command: string, options: Record<string, unknown>) => void) =>
  ((command: string, _args: string[], options: Record<string, unknown>) => { onCall?.(command, options); return child; }) as unknown as typeof spawn;

test("reconnect refuses a caller that is not a person at a terminal", async () => {
  const { io, err } = humanIo();
  io.confirm = undefined;
  assert.equal(await runReconnectProvider(io, "claude", { spawnProcess: (() => { throw new Error("must not launch"); }) as unknown as typeof spawn }), 1);
  assert.ok(err.length > 0);
});

test("reconnect does not report success when the sign-in process fails to start or exits at once", async () => {
  const failing = fakeChild();
  const first = humanIo();
  const pending = runReconnectProvider(first.io, "codex", { spawnProcess: fakeSpawn(failing), settleMs: 500 });
  failing.emit("error", Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }));
  assert.equal(await pending, 1);
  assert.equal(first.out.length, 0, "no success line");

  const exiting = fakeChild();
  const second = humanIo();
  const pendingExit = runReconnectProvider(second.io, "claude", { spawnProcess: fakeSpawn(exiting), settleMs: 500 });
  exiting.emit("exit", 1);
  assert.equal(await pendingExit, 1);
  assert.equal(second.out.length, 0);
  assert.match(second.err.join(" "), /exited with code 1/);

  const healthy = fakeChild();
  const third = humanIo();
  assert.equal(await runReconnectProvider(third.io, "claude", { spawnProcess: fakeSpawn(healthy), settleMs: 20 }), 0);
  assert.match(third.out.join(" "), /Opening sign-in for claude/);
});

test("reconnect launches through a shell on Windows so npm .cmd shims resolve, and not on other platforms", async () => {
  const seen: Array<Record<string, unknown>> = [];
  for (const platform of ["win32", "linux"] as const) {
    const child = fakeChild();
    const { io } = humanIo();
    await runReconnectProvider(io, "claude", { spawnProcess: fakeSpawn(child, (_c, options) => seen.push(options)), settleMs: 5, platform });
  }
  assert.equal(seen[0]?.shell, true);
  assert.equal(seen[1]?.shell, false);
});
