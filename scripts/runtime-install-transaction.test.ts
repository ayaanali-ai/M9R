import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hasPendingRuntimeTransaction, installRuntimeTransaction, recoverRuntimeTransactions } from "@/lib/native/runtime-install-transaction";
import { createHash, randomUUID } from "node:crypto";

test("interrupted updates restore verified backups and reject tampering before replacement", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-recovery-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const transaction = join(home, "runtime-backups", randomUUID());
  mkdirSync(join(transaction, "previous"), { recursive: true });
  const target = join(bin, "engine");
  const previous = join(transaction, "previous", "engine");
  writeFileSync(target, "new"); writeFileSync(previous, "old");
  const record = { status: "applying", targetDir: bin, files: [{ path: "engine", existed: true, previousSha256: createHash("sha256").update("old").digest("hex") }] };
  const journal = join(transaction, "transaction.json");
  writeFileSync(journal, JSON.stringify(record));
  try {
    assert.equal(hasPendingRuntimeTransaction(bin), true);
    writeFileSync(previous, "tampered");
    assert.throws(() => recoverRuntimeTransactions(bin, () => { throw new Error("must not replace"); }), /backup hash mismatch/);
    assert.equal(readFileSync(target, "utf8"), "new");
    writeFileSync(previous, "old");
    recoverRuntimeTransactions(bin, (from, to) => { copyFileSync(from, to); return []; });
    assert.equal(readFileSync(target, "utf8"), "old");
    assert.equal(hasPendingRuntimeTransaction(bin), false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a failed component replacement restores all previous runtime files", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-rollback-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const files = ["engine", "broker", "new-host"].map((name) => ({ from: join(home, name), to: join(bin, name) }));
  for (const file of files) writeFileSync(file.from, "new");
  writeFileSync(files[0]!.to, "old-engine"); writeFileSync(files[1]!.to, "old-broker");
  let calls = 0;
  try {
    assert.throws(() => installRuntimeTransaction(bin, files, (from, to) => {
      copyFileSync(from, to); if (++calls === 3) throw new Error("simulated third-component failure"); return [];
    }), /previous runtime was restored/);
    assert.equal(readFileSync(files[0]!.to, "utf8"), "old-engine");
    assert.equal(readFileSync(files[1]!.to, "utf8"), "old-broker");
    assert.equal(existsSync(files[2]!.to), false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("runtime update replaces changed files, skips identical files, and removes obsolete owned files transactionally", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-reconcile-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const engineSource = join(home, "engine-source");
  const brokerSource = join(home, "broker-source");
  const engine = join(bin, "engine");
  const broker = join(bin, "broker");
  const oldHook = join(bin, "m9r-hook-old.exe");
  writeFileSync(engineSource, "engine-v2");
  writeFileSync(brokerSource, "broker-v1");
  writeFileSync(engine, "engine-v1");
  writeFileSync(broker, "broker-v1");
  writeFileSync(oldHook, "old-hook");
  const replaced: string[] = [];
  try {
    const changed = installRuntimeTransaction(bin, [
      { from: engineSource, to: engine },
      { from: brokerSource, to: broker },
    ], (from, to) => { replaced.push(to); copyFileSync(from, to); return []; }, [oldHook]);
    assert.deepEqual(replaced, [engine], "only the changed engine is replaced");
    assert.equal(readFileSync(engine, "utf8"), "engine-v2");
    assert.equal(readFileSync(broker, "utf8"), "broker-v1");
    assert.equal(existsSync(oldHook), false, "obsolete owned runtime files are removed");
    const backupRoot = join(home, "runtime-backups");
    assert.equal(existsSync(backupRoot) ? readdirSync(backupRoot).length : 0, 0, "successful updates leave no prior runtime snapshot behind");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a locked stable target aborts and rolls the full package back without creating retired siblings", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-locked-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const sourceA = join(home, "a-source"); const sourceB = join(home, "b-source");
  const targetA = join(bin, "a.exe"); const targetB = join(bin, "b.exe");
  writeFileSync(sourceA, "new-a"); writeFileSync(sourceB, "new-b");
  writeFileSync(targetA, "old-a"); writeFileSync(targetB, "old-b");
  let replaceCalls = 0;
  try {
    assert.throws(() => installRuntimeTransaction(bin, [
      { from: sourceA, to: targetA },
      { from: sourceB, to: targetB },
    ], (from, to) => {
      if (++replaceCalls === 2) throw new Error(`locked: ${to}`);
      copyFileSync(from, to);
      return [];
    }), /previous runtime was restored/);
    assert.equal(readFileSync(targetA, "utf8"), "old-a");
    assert.equal(readFileSync(targetB, "utf8"), "old-b");
    assert.deepEqual(readdirSync(bin).sort(), ["a.exe", "b.exe"]);
    const backupRoot = join(home, "runtime-backups");
    assert.equal(existsSync(backupRoot) ? readdirSync(backupRoot).length : 0, 0, "a clean rollback removes temporary package snapshots");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a stale target changed during staging is preserved and the package update rolls back", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-stale-race-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const source = join(home, "engine-source");
  const engine = join(bin, "engine.exe");
  const obsolete = join(bin, "m9r-engine.exe.m9r-retired-previous");
  writeFileSync(source, "new-engine");
  writeFileSync(engine, "old-engine");
  writeFileSync(obsolete, "M9R-owned-old-image");
  try {
    assert.throws(() => installRuntimeTransaction(bin, [{ from: source, to: engine }], (from, to) => {
      copyFileSync(from, to);
      writeFileSync(obsolete, "user-modified-after-plan");
      return [];
    }, [obsolete]), /target changed during update/);
    assert.equal(readFileSync(engine, "utf8"), "old-engine", "earlier file replacements roll back");
    assert.equal(readFileSync(obsolete, "utf8"), "user-modified-after-plan", "a changed stale file is never deleted");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("rollback verifies the restored target against the recorded backup hash, not a re-hash of the backup file itself", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-rollback-verify-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const sourceA = join(home, "a-source"); const sourceB = join(home, "b-source");
  const targetA = join(bin, "a.exe"); const targetB = join(bin, "b.exe");
  writeFileSync(sourceA, "new-a"); writeFileSync(sourceB, "new-b");
  writeFileSync(targetA, "old-a"); writeFileSync(targetB, "old-b");
  let replaceCalls = 0;
  try {
    // The second replace() call (installing b) fails, forcing a rollback of a. During
    // that rollback, replace() is called again for a's restore (3rd call) and corrupts
    // the target instead of actually restoring it -- simulating a `replace()` that
    // reports success without actually writing the recorded bytes. Comparing the
    // restored target's own hash against the recorded previousSha256 (P2-02's fix) must
    // catch this; re-hashing the backup file (the old, buggy comparison) would not, since
    // the backup file itself was never touched.
    assert.throws(() => installRuntimeTransaction(bin, [
      { from: sourceA, to: targetA },
      { from: sourceB, to: targetB },
    ], (from, to) => {
      replaceCalls += 1;
      if (replaceCalls === 2) throw new Error("locked: b");
      if (replaceCalls === 3) { writeFileSync(to, "corrupted-during-rollback"); return []; }
      copyFileSync(from, to);
      return [];
    }), /Rollback hash mismatch|requires recovery/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a successfully pruned rollback reports cleanup, not a preserved transaction that no longer exists", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-rollback-message-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const sourceA = join(home, "a-source"); const sourceB = join(home, "b-source");
  const targetA = join(bin, "a.exe"); const targetB = join(bin, "b.exe");
  writeFileSync(sourceA, "new-a"); writeFileSync(sourceB, "new-b");
  writeFileSync(targetA, "old-a"); writeFileSync(targetB, "old-b");
  let replaceCalls = 0;
  try {
    let message = "";
    try {
      installRuntimeTransaction(bin, [
        { from: sourceA, to: targetA },
        { from: sourceB, to: targetB },
      ], (from, to) => {
        if (++replaceCalls === 2) throw new Error("locked: b");
        copyFileSync(from, to);
        return [];
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    assert.match(message, /rollback transaction was cleaned up/, "a transaction that was actually pruned must not be reported as preserved");
    assert.doesNotMatch(message, /Preserved transaction:/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("recoverRuntimeTransactions matches the target directory case-insensitively on Windows", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-case-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const transaction = join(home, "runtime-backups", randomUUID());
  mkdirSync(join(transaction, "previous"), { recursive: true });
  const target = join(bin, "engine");
  const previous = join(transaction, "previous", "engine");
  writeFileSync(target, "new"); writeFileSync(previous, "old");
  // Journal records the target directory with different casing than what the caller
  // passes to recoverRuntimeTransactions -- this must still match on Windows.
  const recordedTargetDir = process.platform === "win32" ? bin.toUpperCase() : bin;
  const record = { status: "applying", targetDir: recordedTargetDir, files: [{ path: "engine", existed: true, previousSha256: createHash("sha256").update("old").digest("hex"), applied: true }] };
  writeFileSync(join(transaction, "transaction.json"), JSON.stringify(record));
  try {
    recoverRuntimeTransactions(bin, (from, to) => { copyFileSync(from, to); return []; });
    if (process.platform === "win32") {
      assert.equal(readFileSync(target, "utf8"), "old", "a differently-cased recorded targetDir must still be recognized as this installation's own transaction");
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("recovery never deletes a new file that installRuntimeTransaction never got around to creating", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-unapplied-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const transaction = join(home, "runtime-backups", randomUUID());
  mkdirSync(transaction, { recursive: true });
  // A brand-new file (existed: false) that this transaction journaled but never applied
  // (applied: false) -- something unrelated now occupies that path, and recovery must
  // leave it alone rather than deleting it as if it were an owned, never-completed write.
  const unrelatedFile = join(bin, "new-file.exe");
  writeFileSync(unrelatedFile, "something-unrelated-wrote-this");
  const record = { status: "applying", targetDir: bin, files: [{ path: "new-file.exe", existed: false, previousSha256: null, applied: false }] };
  writeFileSync(join(transaction, "transaction.json"), JSON.stringify(record));
  try {
    recoverRuntimeTransactions(bin, () => { throw new Error("must not replace"); });
    assert.equal(readFileSync(unrelatedFile, "utf8"), "something-unrelated-wrote-this", "a never-applied new-file entry must not be deleted during recovery");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("one tampered transaction does not block recovery of another, independently recoverable transaction", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-isolation-"));
  const bin = join(home, "bin"); mkdirSync(bin);

  const goodTransaction = join(home, "runtime-backups", randomUUID());
  mkdirSync(join(goodTransaction, "previous"), { recursive: true });
  const goodTarget = join(bin, "good.exe");
  const goodPrevious = join(goodTransaction, "previous", "good.exe");
  writeFileSync(goodTarget, "new-good"); writeFileSync(goodPrevious, "old-good");
  writeFileSync(join(goodTransaction, "transaction.json"), JSON.stringify({
    status: "applying", targetDir: bin,
    files: [{ path: "good.exe", existed: true, previousSha256: createHash("sha256").update("old-good").digest("hex"), applied: true }],
  }));

  const badTransaction = join(home, "runtime-backups", randomUUID());
  mkdirSync(join(badTransaction, "previous"), { recursive: true });
  const badTarget = join(bin, "bad.exe");
  const badPrevious = join(badTransaction, "previous", "bad.exe");
  writeFileSync(badTarget, "new-bad"); writeFileSync(badPrevious, "tampered");
  writeFileSync(join(badTransaction, "transaction.json"), JSON.stringify({
    status: "applying", targetDir: bin,
    // previousSha256 does not match the tampered backup file -- this transaction is unsafe.
    files: [{ path: "bad.exe", existed: true, previousSha256: createHash("sha256").update("old-bad").digest("hex"), applied: true }],
  }));

  try {
    assert.throws(() => recoverRuntimeTransactions(bin, (from, to) => { copyFileSync(from, to); return []; }),
      /could not safely process 1 transaction/);
    // The good transaction must still have been recovered despite the bad one failing.
    assert.equal(readFileSync(goodTarget, "utf8"), "old-good", "an independently recoverable transaction must not be blocked by a sibling's tampering");
    assert.equal(readFileSync(badTarget, "utf8"), "new-bad", "the unsafe transaction's target is left untouched, preserved for inspection");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("invalid or missing sources cannot partially update a runtime", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-preflight-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const from = join(home, "source"); const to = join(bin, "engine");
  writeFileSync(from, "new"); writeFileSync(to, "old");
  try {
    assert.throws(() => installRuntimeTransaction(bin, [{ from, to }, { from: join(home, "missing"), to: join(bin, "broker") }], () => { throw new Error("must not replace"); }));
    assert.equal(readFileSync(to, "utf8"), "old");
    assert.throws(() => installRuntimeTransaction(bin, [{ from, to: join(home, "outside") }], () => []), /outside/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
