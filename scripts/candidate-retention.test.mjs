import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

test("pruneOldCandidates never deletes an uncompleted (mid-build or resumable) candidate", () => {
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

    assert.equal(existsSync(join(root, incompleteId)), true, "an uncompleted candidate must survive pruning unconditionally");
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
