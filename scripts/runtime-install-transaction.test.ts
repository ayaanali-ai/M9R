import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hasPendingRuntimeTransaction, installRuntimeTransaction, pruneCompletedRuntimeTransactions, recoverRuntimeTransactions } from "@/lib/native/runtime-install-transaction";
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
  const orphan=join(bin,"m9r-abandoned.exe");
  const manifest=join(bin,"m9r-build-info.json");
  const fresh=join(home,"fresh.json");
  writeFileSync(fresh,JSON.stringify({artifacts:{engine:"new",broker:"same"}}));
  writeFileSync(orphan,"orphan");
  writeFileSync(manifest,JSON.stringify({artifacts:{"m9r-abandoned.exe":createHash("sha256").update("orphan").digest("hex")}}));
  for(const name of ["state.db","settings.json","broker.log"]) writeFileSync(join(bin,name),"keep");
  const replaced: string[] = [];
  try {
    const changed = installRuntimeTransaction(bin, [
      { from: engineSource, to: engine },
      { from: brokerSource, to: broker },
      { from: fresh, to: manifest },
    ], (from, to) => { replaced.push(to); copyFileSync(from, to); return []; }, [oldHook]);
    assert.equal(existsSync(orphan),false);
    for(const name of ["state.db","settings.json","broker.log"]) assert.equal(readFileSync(join(bin,name),"utf8"),"keep");
    assert.deepEqual(replaced, [engine,manifest], "unchanged broker is skipped");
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

// ---- Section 3A-3 additions -----------------------------------------------------------------------------------------

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const nodeFs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");

function applyingTransaction(home: string, bin: string, entries: Array<{ path: string; previous?: string; existed: boolean; applied?: boolean; sha256?: string }>, options: { targetDir?: string; mtime?: Date } = {}): string {
  const transaction = join(home, "runtime-backups", randomUUID());
  mkdirSync(join(transaction, "previous"), { recursive: true });
  for (const entry of entries) if (entry.previous !== undefined) writeFileSync(join(transaction, "previous", entry.path), entry.previous);
  const journal = join(transaction, "transaction.json");
  writeFileSync(journal, JSON.stringify({ status: "applying", targetDir: options.targetDir ?? bin,
    files: entries.map((entry) => ({ path: entry.path, existed: entry.existed, previousSha256: entry.previous === undefined ? null : sha(entry.previous),
      ...(entry.applied === undefined ? {} : { applied: entry.applied }), ...(entry.sha256 ? { sha256: entry.sha256 } : {}) })) }));
  if (options.mtime) utimesSync(journal, options.mtime, options.mtime);
  return transaction;
}

test("a failing final rollback journal write never masks the original update error", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-journal-fail-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const files = ["engine", "broker"].map((name) => ({ from: join(home, name), to: join(bin, name) }));
  for (const file of files) writeFileSync(file.from, "new");
  writeFileSync(files[0]!.to, "old-engine"); writeFileSync(files[1]!.to, "old-broker");
  const original = nodeFs.renameSync;
  let failJournal = false;
  (nodeFs as unknown as { renameSync: typeof original }).renameSync = ((from: string, to: string) => {
    if (failJournal && String(to).endsWith("transaction.json")) throw Object.assign(new Error("EIO: injected journal write failure"), { code: "EIO" });
    return original(from, to);
  }) as typeof original;
  syncBuiltinESMExports();
  let calls = 0;
  try {
    assert.throws(() => installRuntimeTransaction(bin, files, (from, to) => {
      copyFileSync(from, to);
      if (++calls === 2) { failJournal = true; throw new Error("simulated second-component failure"); }
      return [];
    }), (error: Error) => /previous runtime was restored|rollback requires recovery/.test(error.message) && /simulated second-component failure/.test(error.message),
    "the thrown error explains the update failure, not the journal write that failed afterwards");
    assert.equal(readFileSync(files[0]!.to, "utf8"), "old-engine");
  } finally {
    (nodeFs as unknown as { renameSync: typeof original }).renameSync = original;
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  }
});

test("recovery skips a journal that belongs to a sibling installation instead of failing the whole pass", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-sibling-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const sibling = join(home, "other-bin"); mkdirSync(sibling);
  writeFileSync(join(bin, "engine"), "new"); writeFileSync(join(sibling, "engine"), "sibling-new");
  const own = applyingTransaction(home, bin, [{ path: "engine", previous: "old", existed: true, applied: true }]);
  const foreign = applyingTransaction(home, bin, [{ path: "engine", previous: "sibling-old", existed: true, applied: true }], { targetDir: sibling });
  try {
    assert.doesNotThrow(() => recoverRuntimeTransactions(bin, (from, to) => { copyFileSync(from, to); return []; }));
    assert.equal(readFileSync(join(bin, "engine"), "utf8"), "old", "this installation's own transaction was recovered");
    assert.equal(readFileSync(join(sibling, "engine"), "utf8"), "sibling-new", "the sibling installation was not touched by this pass");
    assert.equal(JSON.parse(readFileSync(join(foreign, "transaction.json"), "utf8")).status, "applying", "its journal is left for its own recovery");
    void own;
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("two interrupted updates on one file are undone newest first, ending at the original", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-order-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  writeFileSync(join(bin, "engine"), "v3");
  // v1 -> v2 was interrupted first (its backup holds v1); v2 -> v3 was interrupted later (its backup holds v2).
  applyingTransaction(home, bin, [{ path: "engine", previous: "v1", existed: true, applied: true }], { mtime: new Date("2026-01-01T00:00:00Z") });
  applyingTransaction(home, bin, [{ path: "engine", previous: "v2", existed: true, applied: true }], { mtime: new Date("2026-01-02T00:00:00Z") });
  try {
    recoverRuntimeTransactions(bin, (from, to) => { copyFileSync(from, to); return []; });
    assert.equal(readFileSync(join(bin, "engine"), "utf8"), "v1", "undoing newest then oldest ends at the original, not at a middle state");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a legacy journal without per-file applied flags never deletes a new-file target unless it is exactly what the update installed", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-legacy-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  writeFileSync(join(bin, "ours.exe"), "exactly what the update installed");
  writeFileSync(join(bin, "theirs.exe"), "a pre-existing file the update refused to overwrite");
  applyingTransaction(home, bin, [
    { path: "ours.exe", existed: false, sha256: sha("exactly what the update installed") },
    { path: "theirs.exe", existed: false, sha256: sha("the new build's theirs.exe") },
  ]);
  try {
    recoverRuntimeTransactions(bin, () => { throw new Error("must not replace"); });
    assert.equal(existsSync(join(bin, "ours.exe")), false, "a file that is byte-identical to the install is removed as part of the rollback");
    assert.equal(readFileSync(join(bin, "theirs.exe"), "utf8"), "a pre-existing file the update refused to overwrite", "anything else is preserved");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("pruning discards a long-abandoned 'preparing' transaction but keeps a fresh one", () => {
  const home = mkdtempSync(join(tmpdir(), "m9r-runtime-preparing-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  const make = (age: Date) => {
    const transaction = join(home, "runtime-backups", randomUUID());
    mkdirSync(join(transaction, "next"), { recursive: true });
    writeFileSync(join(transaction, "next", "engine"), "staged");
    const journal = join(transaction, "transaction.json");
    writeFileSync(journal, JSON.stringify({ status: "preparing", targetDir: bin, files: [] }));
    utimesSync(journal, age, age);
    return transaction;
  };
  const stale = make(new Date(Date.now() - 3 * 24 * 3600 * 1000));
  const fresh = make(new Date());
  try {
    pruneCompletedRuntimeTransactions(bin);
    assert.equal(existsSync(stale), false, "an abandoned staging directory is removed");
    assert.equal(existsSync(fresh), true, "a concurrent install still staging is never raced");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

import { nativePaths, runNativeCommand, type NativeIo } from "@/lib/native/native-commands";
test("repeat setup reconciles an abandoned image without treating stdout as runtime code",async()=>{
  const home=mkdtempSync(join(tmpdir(),"m9r-repeat-"));
  try{
    const engine=join(home,"m9r-engine.exe");
    writeFileSync(engine,"fixture");
    const io:NativeIo={homeDir:home,env:{M9R_HOME:join(home,".m9r"),M9R_ENGINE:engine,M9R_NO_DAEMON:"1",CLAUDE_CONFIG_DIR:join(home,".claude")},
      out:()=>{},err:()=>{},autostart:{enable:()=>true,disable:()=>true,isOn:()=>false},
      installLocalBrokerAutostart:async()=>({ok:true,message:"fixture"}),
      removeLocalBrokerAutostart:async()=>({ok:true,message:"fixture"})};
    const setup=()=>runNativeCommand("setup",["--yes"],io);
    assert.equal(await setup(),0);
    const paths=nativePaths(io);
    const abandoned=join(paths.m9r,"bin","m9r-engine.exe.m9r-retired-lost");
    const log=join(paths.m9r,"bin","engine-stdout.log");
    writeFileSync(abandoned,"old");
    writeFileSync(log,"keep");
    const record=JSON.parse(readFileSync(paths.manifest,"utf8"));
    record.runtimeFiles.push(log);
    writeFileSync(paths.manifest,JSON.stringify(record));
    assert.equal(await setup(),0);
    assert.equal(existsSync(abandoned),false);
    assert.equal(readFileSync(log,"utf8"),"keep");
  }finally{rmSync(home,{recursive:true,force:true});}
});
