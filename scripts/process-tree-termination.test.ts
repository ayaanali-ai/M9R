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
