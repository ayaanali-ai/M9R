// Gate (Section 3A-4): a test file that exists on disk but is in no gate is a test that silently proves nothing -- 190 of
// them had accumulated before this existed. Every test file in the repository must be EITHER in scripts/test-files.json
// (run by `npm test`, check:full and Guard 3C) OR in scripts/test-manifest-exclusions.json with a category and a reason.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEST_FILE = /\.test\.(?:ts|tsx|mjs|js)$/;
const CATEGORIES = new Set(["B", "C", "D", "quarantined"]);

/** Every test file git knows about -- tracked, or new and not ignored -- so a freshly added file is caught before it is ever committed. */
function testFilesOnDisk(): string[] {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.test.ts", "*.test.tsx", "*.test.mjs", "*.test.js"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  return listed.split("\0").filter((file) => file && TEST_FILE.test(file) && existsSync(join(root, file))).map((file) => file.replaceAll("\\", "/"));
}

export function readManifests(): { registered: Set<string>; excluded: Map<string, { category: string; reason: string }> } {
  const registered = new Set((JSON.parse(readFileSync(join(root, "scripts", "test-files.json"), "utf8")) as string[]).map((name) => `scripts/${name}`));
  const exclusions = JSON.parse(readFileSync(join(root, "scripts", "test-manifest-exclusions.json"), "utf8")) as { excluded: Array<{ file: string; category: string; reason: string }> };
  return { registered, excluded: new Map(exclusions.excluded.map((entry) => [entry.file, entry])) };
}

test("every test file on disk is either run by the gate or explicitly excluded with a reason", () => {
  const onDisk = testFilesOnDisk();
  const { registered, excluded } = readManifests();
  const unaccounted = onDisk.filter((file) => !registered.has(file) && !excluded.has(file)).sort();
  assert.deepEqual(unaccounted, [], `These test files are in NO gate. Add each to scripts/test-files.json (and make it pass), or to ` +
    `scripts/test-manifest-exclusions.json with a category (B web/other suite, C live/manual, D retired, quarantined) and a reason:\n  ${unaccounted.join("\n  ")}`);
});

test("the exclusion manifest is well-formed, current, and never overlaps the gated manifest", () => {
  const { registered, excluded } = readManifests();
  const raw = (JSON.parse(readFileSync(join(root, "scripts", "test-manifest-exclusions.json"), "utf8")) as { excluded: Array<{ file: string; category: string; reason: string }> }).excluded;
  assert.equal(raw.length, excluded.size, "no file is listed twice in the exclusion manifest");
  for (const entry of raw) {
    assert.ok(TEST_FILE.test(entry.file), `${entry.file} is not a test file name`);
    assert.ok(CATEGORIES.has(entry.category), `${entry.file}: category must be one of ${[...CATEGORIES].join(", ")}`);
    assert.ok(typeof entry.reason === "string" && entry.reason.trim().length >= 10, `${entry.file}: a real reason is required`);
    assert.ok(existsSync(join(root, entry.file)), `${entry.file} no longer exists; remove its exclusion`);
    assert.equal(registered.has(entry.file), false, `${entry.file} is both gated and excluded; it is one or the other`);
  }
});
