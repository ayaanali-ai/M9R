import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, utimesSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pruneOldCandidates, CANDIDATE_RETENTION } from "./candidate-retention.mjs";

function makeCandidate(root, id, { completed = true } = {}) {
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true });
  if (completed) writeFileSync(join(dir, "candidate.json"), "{}");
  return dir;
}

test("pruneOldCandidates keeps only the most recent completed candidates", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-candidate-retention-"));
  try {
    const ids = ["2026-12-01T00-00-00-000Z-aaaaaaaa", "2026-12-01T01-00-00-000Z-bbbbbbbb",
      "2026-12-01T02-00-00-000Z-cccccccc", "2026-12-01T03-00-00-000Z-dddddddd"];
    for (const id of ids) makeCandidate(root, id);
    const keepId = "2026-12-01T04-00-00-000Z-eeeeeeee";
    makeCandidate(root, keepId);

    const pruned = pruneOldCandidates(root, keepId, () => {});

    // CANDIDATE_RETENTION (3) total kept, including keepId: keepId + the 2 newest
    // of the 4 pre-existing completed candidates, so the 2 oldest are pruned.
    assert.deepEqual(pruned, [ids[0], ids[1]]);
    assert.equal(existsSync(join(root, ids[0])), false);
    assert.equal(existsSync(join(root, ids[1])), false);
    for (const id of [ids[2], ids[3], keepId]) assert.equal(existsSync(join(root, id)), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pruneOldCandidates keeps a recent uncompleted (mid-build or resumable) candidate", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-candidate-retention-incomplete-"));
  try {
    const incompleteId = "2026-12-01T00-00-00-000Z-11111111";
    makeCandidate(root, incompleteId, { completed: false });
    const keepId = "2026-12-01T05-00-00-000Z-22222222";
    makeCandidate(root, keepId);
    // Push the completed-candidate count past retention so pruning would run at all.
    for (let i = 1; i <= CANDIDATE_RETENTION + 1; i += 1) {
      makeCandidate(root, `2026-12-01T0${i}-30-00-000Z-${"3".repeat(8)}`);
    }

    pruneOldCandidates(root, keepId, () => {});

    assert.equal(existsSync(join(root, incompleteId)), true, "an uncompleted candidate must survive while recent");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pruneOldCandidates is a no-op when within retention", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-candidate-retention-within-"));
  try {
    const keepId = "2026-12-01T00-00-00-000Z-ffffffff";
    makeCandidate(root, keepId);
    makeCandidate(root, "2026-12-01T01-00-00-000Z-00000000");

    const pruned = pruneOldCandidates(root, keepId, () => {});

    assert.deepEqual(pruned, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("seven-day expiry protects active builds and user data", t => {
  const root = mkdtempSync(join(tmpdir(), "m9r-expiry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ids = ["aaaaaaaa","bbbbbbbb","cccccccc"].map(hash => "2026-12-01T00-00-00-000Z-" + hash);
  for (const [i,id] of ids.entries()) {
    const dir = makeCandidate(root, id, { completed: false });
    if (!i) {
      const cli = join(dir, "cli-dist");
      mkdirSync(cli);
      for (const name of ["cloud-memory.js","restart-recovery.js"]) {
        writeFileSync(join(cli,name),"");
        utimesSync(join(cli,name),1,1);
      }
      utimesSync(cli,1,1);
    }
    if (i) {
      const file = join(dir,"runtime", i === 1 ? "state.db-wal" : "build.log");
      mkdirSync(join(dir,"runtime"));
      writeFileSync(file, "");
      if (i === 1) utimesSync(file, 1, 1);
      utimesSync(join(dir,"runtime"),1,1);
    }
    utimesSync(dir, 1, 1);
  }
  assert.deepEqual(pruneOldCandidates(root, "current", () => {}), [ids[0]]);
});

test("installer keeps current, two prior and crash-referenced symbols", {skip: process.platform !== "win32"}, t => {
  const root = mkdtempSync(join(tmpdir(), "m9r-symbols-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const symbols = join(root, "overlay-diagnostics", "symbols");
  const ids = Array.from("abcde", c => c.repeat(64));
  ids.forEach((id,i) => {
    const dir = join(symbols,id);
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,"m9r_overlay.pdb"),"");
    utimesSync(dir, i+10, i+10);
  });
  mkdirSync(join(root,"overlay-dumps"));
  writeFileSync(join(root,"overlay-dumps",`overlay-1234567890123-${ids[0]}-1-aaaaaaaaaaaaaaaa.dmp`),"");
  const fn = readFileSync("scripts/install-m9r.ps1","utf8").match(/function Remove-OldOverlaySymbols[^]*?\n\}/)?.[0];
  assert.ok(fn);
  const result = spawnSync("powershell.exe",["-NoProfile","-Command",fn+"\nRemove-OldOverlaySymbols "+ids[4]],{env:{...process.env,M9R_HOME:root}});
  assert.equal(result.status,0,String(result.stderr));
  assert.deepEqual(ids.map(id=>existsSync(join(symbols,id))),[true,false,true,true,true]);
});
