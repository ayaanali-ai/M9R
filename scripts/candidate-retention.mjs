// Retention for engine/candidates/ build outputs. Split out of build-candidate.mjs
// so it can be unit tested without importing that script (which runs build-flow
// guards -- branch/dirty checks, a full typecheck, the behavioral test suite --
// as import-time side effects).
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export const CANDIDATE_RETENTION = 3;

/**
 * Deletes completed candidate directories under candidatesRoot beyond the most
 * recent CANDIDATE_RETENTION, excluding keepId (the candidate this build just
 * produced). A candidate without candidate.json is still mid-build or a live
 * --resume target, never a deletion candidate -- the same caution
 * pruneCompletedRuntimeTransactions (src/lib/native/runtime-install-transaction.ts)
 * applies to anything not provably finished.
 */
export function pruneOldCandidates(candidatesRoot, keepId, log = console.log) {
  let entries;
  try { entries = readdirSync(candidatesRoot, { withFileTypes: true }); } catch { return []; }
  const completed = entries
    .filter((entry) => entry.isDirectory() && entry.name !== keepId && existsSync(join(candidatesRoot, entry.name, "candidate.json")))
    .map((entry) => entry.name)
    .sort(); // candidate ids are ISO-timestamp-prefixed, so lexical sort is chronological
  const toRemove = completed.slice(0, Math.max(0, completed.length - (CANDIDATE_RETENTION - 1)));
  const pruned = [];
  for (const name of toRemove) {
    try {
      rmSync(join(candidatesRoot, name), { recursive: true, force: true });
      log(`Pruned old candidate: ${name}`);
      pruned.push(name);
    } catch (error) {
      console.warn(`Could not prune old candidate ${name}: ${error.message}`);
    }
  }
  return pruned;
}
