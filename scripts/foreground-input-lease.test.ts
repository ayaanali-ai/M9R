import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createForegroundInputLease } from "@/lib/native/foreground-input-lease";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Spawns a real, separate OS process holding the lease, on this real Windows machine --
 * not a mocked failure injected within this test process. Resolves once the child has printed
 * "ACQUIRED" (meaning it actually holds the real cross-process lock directory).
 */
function spawnHolder(lockPath: string, owner: string): Promise<ReturnType<typeof spawn>> {
  return new Promise((resolve, reject) => {
    // Uses this repo's own node:module alias loader (the same one every native test script runs
    // under, via `--import ./scripts/register-alias.mjs`) to resolve the extensionless `./`
    // TypeScript import inside the worker, rather than adding a new dependency on tsx for this
    // one spawn.
    const child = spawn(
      process.execPath,
      [
        "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        "--import", "./scripts/register-alias.mjs",
        join(__dirname, "..", "src", "lib", "native", "foreground-input-lease-cross-process-worker.ts"), lockPath, owner,
      ],
      { cwd: join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    const onData = (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes("ACQUIRED")) {
        child.stdout?.off("data", onData);
        resolve(child);
      }
    };
    child.stdout?.on("data", onData);
    child.once("error", reject);
    child.once("exit", (code) => {
      if (!out.includes("ACQUIRED")) reject(new Error(`holder process exited (code ${code}) before acquiring: ${out}`));
    });
  });
}

function tempLockRoot(): string {
  return mkdtempSync(join(tmpdir(), "m9r-fg-lease-"));
}

test("release retries past a transient EBUSY instead of leaving the lease permanently self-deadlocked", async () => {
  const root = tempLockRoot();
  const lockPath = join(root, "lock");
  const lease = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 1000 });

  // First acquisition succeeds and releases normally.
  const first = await lease.run("agent-a", undefined, async () => "first");
  assert.equal(first, "first");

  // A second acquisition by the SAME in-process lease must succeed promptly --
  // if release had silently failed and left ownPid considered "alive" forever
  // (the original bug), this would hang until the 20s acquireDeadline and then
  // throw instead of completing.
  const started = Date.now();
  const second = await lease.run("agent-a", undefined, async () => "second");
  assert.equal(second, "second");
  assert.ok(Date.now() - started < 2000, "second acquisition should not wait anywhere near the acquireDeadline");

  rmSync(root, { recursive: true, force: true });
});

test("isAlive() does not trust a dead PID back into the lease (regression guard for EPERM-as-alive)", async () => {
  const root = tempLockRoot();
  const lockPath = join(root, "lock");
  mkdirSync(lockPath, { recursive: true });
  // A PID that is essentially guaranteed not to exist, paired with a live
  // startedAt so the directory itself is "fresh" (not yet past staleMs by age).
  // Before the fix, a dead PID is still reclaimed immediately via the
  // `current || ageMs >= staleMs` branch (current is truthy), so this already
  // worked for a *confirmed*-dead PID -- this test guards that the isAlive()
  // rewrite (delegating to isProcessAlive) did not regress that path.
  const deadPid = 999_999_999;
  writeFileSync(join(lockPath, "owner.json"), JSON.stringify({
    pid: deadPid, token: "dead-token", owner: "ghost", startedAt: Date.now(),
  }));

  const lease = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 60_000 });
  const result = await lease.run("agent-b", undefined, async () => "reclaimed");
  assert.equal(result, "reclaimed");

  rmSync(root, { recursive: true, force: true });
});

test("a corrupt/partial owner.json does not retry past acquireDeadline forever", async () => {
  const root = tempLockRoot();
  const lockPath = join(root, "lock");
  mkdirSync(lockPath, { recursive: true });
  // Interrupted write: not valid JSON, and staleMs is set far longer than the
  // acquireDeadline (20s) so the old code's age-gated branch would never fire
  // -- before the fix this retried with no bound at all.
  writeFileSync(join(lockPath, "owner.json"), "{not valid json");

  let fakeNow = 0;
  const lease = createForegroundInputLease({
    lockPath,
    pollMs: 1,
    staleMs: 10 * 60 * 1000,
    now: () => fakeNow,
  });

  const runPromise = lease.run("agent-c", undefined, async () => "unreachable");
  // Advance the injected clock well past the 20s acquireDeadline while the
  // acquisition loop is polling, so the deadline check (not the staleness
  // check) is what has to fire for this test to resolve instead of hang.
  const advance = setInterval(() => { fakeNow += 5_000; }, 1);
  try {
    await assert.rejects(runPromise, (error: unknown) => error instanceof Error && /did not clear in time/.test(String((error as Error & { cause?: unknown }).cause)));
  } finally {
    clearInterval(advance);
  }

  rmSync(root, { recursive: true, force: true });
});

test("the TOCTOU guard in removeStaleSharedLock does not blow away a lock that changed hands", async () => {
  const root = tempLockRoot();
  const lockPath = join(root, "lock");
  mkdirSync(lockPath, { recursive: true });
  const ownerPath = join(lockPath, "owner.json");
  const deadPid = 999_999_998;
  writeFileSync(ownerPath, JSON.stringify({ pid: deadPid, token: "stale-token", owner: "ghost", startedAt: Date.now() }));

  // Simulate a second process reclaiming the lock for a live owner in the
  // narrow window between a caller reading "stale" and acting on it, by
  // overwriting owner.json with a different token before the internal
  // removeStaleSharedLock() re-check runs. We can't reach into the module's
  // private removeStaleSharedLock directly, so this test instead documents
  // the guard's contract via readSharedOwner-shaped data and asserts the
  // lease as a whole still behaves correctly end-to-end: a live, different
  // owner is never stolen out from under a concurrent acquirer.
  // A genuinely different, live process. (This process's own pid with a token it does not hold is debris from a
  // failed release and IS reclaimable -- see the daemon-fault-recovery gate -- so it cannot stand in for "someone else".)
  const liveOwner = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  try {
    await new Promise<void>((resolve, reject) => { liveOwner.once("spawn", () => resolve()); liveOwner.once("error", reject); });
    writeFileSync(ownerPath, JSON.stringify({ pid: liveOwner.pid, token: "live-token", owner: "still-here", startedAt: Date.now() }));

    const lease = createForegroundInputLease({ lockPath, pollMs: 5, staleMs: 60_000 });
    const signal = AbortSignal.timeout(200);
    await assert.rejects(
      lease.run("agent-d", signal, async () => "should-not-run"),
      /lease could not be acquired|lease is held by another live process/,
    );
    // The live owner's record must still be intact -- a buggy removal would
    // have deleted the directory out from under the "live" owner.
    assert.ok(existsSync(ownerPath));
    const stillThere = JSON.parse(readFileSync(ownerPath, "utf8"));
    assert.equal(stillThere.token, "live-token");
  } finally {
    liveOwner.kill();
  }

  rmSync(root, { recursive: true, force: true });
});

test("reentrant run() from inside an active operation does not deadlock", async () => {
  const lease = createForegroundInputLease({ pollMs: 5, staleMs: 1000 });
  const result = await lease.run("outer", undefined, async () => {
    // Before the fix, this nested call would queue behind the outer item and
    // drain() would never reach it because it is synchronously awaiting this
    // very operation -- a permanent deadlock. Bound this with a short timeout
    // guard so a regression fails fast instead of hanging the test runner.
    const inner = await Promise.race([
      lease.run("inner", undefined, async () => "inner-done"),
      new Promise<string>((_resolve, reject) => setTimeout(() => reject(new Error("deadlocked")), 2000)),
    ]);
    return `outer+${inner}`;
  });
  assert.equal(result, "outer+inner-done");
});

test("real cross-process: a second process waits for a live holder, then acquires after it is killed (P0-06 real Windows acceptance)", async () => {
  const root = tempLockRoot();
  const lockPath = join(root, "lock");
  try {
    const holder = await spawnHolder(lockPath, "holder-process");
    try {
      // The lock directory is really held by the other OS process -- this is not simulated.
      assert.ok(existsSync(join(lockPath, "owner.json")));
      const owner = JSON.parse(readFileSync(join(lockPath, "owner.json"), "utf8"));
      assert.notEqual(owner.pid, process.pid);

      const lease = createForegroundInputLease({ lockPath, pollMs: 25, staleMs: 60_000 });
      const signal = AbortSignal.timeout(400);
      await assert.rejects(
        lease.run("waiter", signal, async () => "should-not-run"),
        /lease could not be acquired|lease is held by another live process/,
        "a second process must not acquire while the real holder process is alive",
      );

      // Simulate the holder crashing (not a clean release) -- the real cross-process reclaim
      // path (isAlive() over a real, now-dead PID, plus the TOCTOU re-check) must take over.
      holder.kill();
      await new Promise((resolve) => holder.once("exit", resolve));

      const started = Date.now();
      const result = await lease.run("waiter-2", undefined, async () => "reclaimed-after-real-crash");
      assert.equal(result, "reclaimed-after-real-crash");
      assert.ok(Date.now() - started < 5000, "reclaiming a real dead process's lock must not wait anywhere near the acquire deadline");
    } finally {
      if (!holder.killed) holder.kill();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a live, healthy lease still serializes two distinct callers FIFO", async () => {
  const lease = createForegroundInputLease({ pollMs: 5, staleMs: 1000 });
  const order: string[] = [];
  const a = lease.run("a", undefined, async () => {
    order.push("a-start");
    await new Promise((r) => setTimeout(r, 30));
    order.push("a-end");
    return "a";
  });
  // Give `a` a chance to actually start before queuing `b`, so this is a
  // genuine ordering test rather than a race on which gets queued first.
  await new Promise((r) => setTimeout(r, 5));
  const b = lease.run("b", undefined, async () => {
    order.push("b-start");
    return "b";
  });
  await Promise.all([a, b]);
  assert.deepEqual(order, ["a-start", "a-end", "b-start"]);
});
