// Retention for engine/candidates/ build outputs. Split out of build-candidate.mjs
// so it can be unit tested without importing that script (which runs build-flow
// guards -- branch/dirty checks, a full typecheck, the behavioral test suite --
// as import-time side effects).
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export const CANDIDATE_RETENTION = 3;

function safeOutput(dir, cutoff, top = true) {
  const stat = lstatSync(dir);
  if (stat.isSymbolicLink() || stat.mtimeMs >= cutoff) return false;
  return !stat.isDirectory() || readdirSync(dir).every(name =>
    (!top || /^(cli-dist|runtime|package|symbols|candidate(-build)?\.json)$/.test(name)) &&
    !/(^state\.db|\.sqlite|^(memory|settings|renders|videos)(\.|$)|backup|recovery(?!\.js$)|\.mp4$)/i.test(name) &&
    safeOutput(join(dir, name), cutoff, false));
}

// Completed releases retain two predecessors. Incomplete builds expire only
// after seven days without a write anywhere in the output tree.
export function pruneOldCandidates(candidatesRoot, keepId, log = console.log) {
  let entries;
  try {
    if (lstatSync(candidatesRoot).isSymbolicLink()) return [];
    entries = readdirSync(candidatesRoot, { withFileTypes: true });
  } catch { return []; }
  const builds = entries.filter(entry => /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{8}$/.test(entry.name)
    && entry.isDirectory() && entry.name !== keepId);
  const completed = builds
    .filter((entry) => existsSync(join(candidatesRoot, entry.name, "candidate.json")))
    .map((entry) => entry.name)
    .sort(); // candidate ids are ISO-timestamp-prefixed, so lexical sort is chronological
  const toRemove = completed.slice(0, Math.max(0, completed.length - (CANDIDATE_RETENTION - 1)));
  const expired = builds.filter(e => !completed.includes(e.name)).map(e => e.name);
  const pruned = [];
  for (const name of [...toRemove, ...expired]) {
    try {
      const incomplete = expired.includes(name);
      if (!safeOutput(join(candidatesRoot, name), incomplete ? Date.now() - 7 * 86400000 : Infinity)) continue;
      if (incomplete && existsSync(join(candidatesRoot, name, "candidate.json"))) continue;
      rmSync(join(candidatesRoot, name), { recursive: true, force: true });
      log(`Pruned old candidate: ${name}`);
      pruned.push(name);
    } catch (error) {
      console.warn(`Could not prune old candidate ${name}: ${error.message}`);
    }
  }
  return pruned;
}
