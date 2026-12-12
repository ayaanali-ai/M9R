import assert from "node:assert/strict";
import test from "node:test";
import { isProcessAlive, isProcessAliveAsync, startParentLivenessWatchdog } from "@/lib/native/process-liveness";

const INVALID_PIDS = [-1, 0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53];

test("an invalid pid is never reported alive, by either probe", async () => {
  for (const pid of INVALID_PIDS) {
    assert.equal(isProcessAlive(pid), false, `isProcessAlive(${pid})`);
    assert.equal(await isProcessAliveAsync(pid), false, `isProcessAliveAsync(${pid})`);
  }
});

test("the current process is alive and a long-gone pid is not", async () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(await isProcessAliveAsync(process.pid), true);
  assert.equal(await isProcessAliveAsync(999_999_999), false);
});

test("a Windows EPERM probe falls back to an ASYNC process-list query and never the sync one", async () => {
  const queried: string[][] = [];
  const deps = {
    platform: "win32" as NodeJS.Platform,
    kill: () => { throw Object.assign(new Error("denied"), { code: "EPERM" }); },
    execFile: (_file: string, args: string[], _options: object, callback: (error: Error | null, stdout: string) => void) => {
      queried.push(args);
      setImmediate(() => callback(null, "False\r\n"));
    },
  };
  assert.equal(await isProcessAliveAsync(4242, deps), false);
  assert.equal(queried.length, 1);
  assert.match(queried[0]!.join(" "), /Get-Process -Id 4242/);
  const unreadable = { ...deps, execFile: (_f: string, _a: string[], _o: object, callback: (error: Error | null, stdout: string) => void) => setImmediate(() => callback(new Error("timed out"), "")) };
  assert.equal(await isProcessAliveAsync(4242, unreadable), true, "an unreadable process list is not proof the process is gone");
});

test("the parent watchdog never overlaps its own liveness checks and still fires when the parent is gone", async () => {
  let inFlight = 0, maxInFlight = 0, calls = 0;
  let gone = 0;
  const stop = startParentLivenessWatchdog({
    parentPid: 4242, intervalMs: 5,
    isAlive: async () => {
      inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight); calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      inFlight -= 1;
      return calls < 3;
    },
    onParentGone: () => { gone += 1; },
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  stop();
  assert.equal(maxInFlight, 1, "a slow check must not be started again while the previous one is still pending");
  assert.equal(gone, 1, "onParentGone fires exactly once");
  assert.equal(calls, 3);
});
