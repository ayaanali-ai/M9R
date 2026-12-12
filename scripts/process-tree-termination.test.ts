import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { spawn } from "node:child_process";
import { terminateProcessTree } from "@/lib/native/process-tree-termination";

function fakeTaskkill() {
  const child = new EventEmitter() as EventEmitter & { kill: () => void };
  let killed = 0;
  child.kill = () => { killed += 1; };
  return { child, killed: () => killed };
}

const injectedSpawn = (child: EventEmitter & { kill: () => void }) => (() => child) as unknown as typeof spawn;

test("process-tree termination does not fall back when taskkill succeeds", async () => {
  const fake = fakeTaskkill();
  let fallbackCount = 0;
  terminateProcessTree(123, () => { fallbackCount += 1; }, { spawnProcess: injectedSpawn(fake.child) });
  fake.child.emit("close", 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fallbackCount, 0);
  assert.equal(fake.killed(), 0);
});

test("process-tree termination falls back when taskkill fails", async () => {
  const fake = fakeTaskkill();
  let fallbackCount = 0;
  terminateProcessTree(123, () => { fallbackCount += 1; }, { spawnProcess: injectedSpawn(fake.child) });
  fake.child.emit("close", 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fallbackCount, 1);
  assert.equal(fake.killed(), 1);
});

test("process-tree termination bounds a hung taskkill and kills the owned child", async () => {
  const fake = fakeTaskkill();
  let fallbackCount = 0;
  terminateProcessTree(123, () => { fallbackCount += 1; }, { timeoutMs: 10, spawnProcess: injectedSpawn(fake.child) });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fallbackCount, 1);
  assert.equal(fake.killed(), 1);
});

test("process-tree termination falls back when taskkill cannot be spawned", () => {
  let fallbackCount = 0;
  terminateProcessTree(123, () => { fallbackCount += 1; }, {
    spawnProcess: (() => { throw new Error("spawn denied"); }) as unknown as typeof spawn,
  });
  assert.equal(fallbackCount, 1);
});

test("process-tree termination refuses a pid that is not a real other process and never launches taskkill for it", () => {
  for (const pid of [0, -1, 1.5, Number.NaN, process.pid]) {
    let spawned = 0, fallbackCount = 0;
    terminateProcessTree(pid, () => { fallbackCount += 1; }, { spawnProcess: (() => { spawned += 1; return new EventEmitter(); }) as unknown as typeof spawn });
    assert.equal(spawned, 0, `taskkill must not be launched for pid ${pid}`);
    assert.equal(fallbackCount, 1, `the owned child's own kill still runs for pid ${pid}`);
  }
});

test("process-tree termination launches taskkill by its absolute System32 path, not by PATH lookup", () => {
  const launched: string[] = [];
  const fake = fakeTaskkill();
  terminateProcessTree(123, () => undefined, {
    platform: "win32", env: { SystemRoot: "C:\\Windows" },
    spawnProcess: ((command: string) => { launched.push(command); return fake.child; }) as unknown as typeof spawn,
  });
  assert.match(launched[0] ?? "", /^C:\\Windows[\\/]System32[\\/]taskkill\.exe$/i);
  fake.child.emit("close", 0);
});

test("a throwing fallback never escapes the spawn-failure path", () => {
  assert.doesNotThrow(() => terminateProcessTree(123, () => { throw new Error("already exited"); }, {
    spawnProcess: (() => { throw new Error("spawn denied"); }) as unknown as typeof spawn,
  }));
});

test("process-tree termination returns a promise that settles once taskkill (or the fallback) has finished", async () => {
  const fake = fakeTaskkill();
  let fallbackCount = 0;
  const settled = terminateProcessTree(123, () => { fallbackCount += 1; }, { spawnProcess: injectedSpawn(fake.child) });
  assert.ok(settled instanceof Promise);
  let done = false;
  void settled.then(() => { done = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false, "still waiting on taskkill");
  fake.child.emit("close", 1);
  await settled;
  assert.equal(fallbackCount, 1);
});
