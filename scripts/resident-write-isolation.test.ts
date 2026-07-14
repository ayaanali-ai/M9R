import assert from "node:assert/strict";
import test from "node:test";

import { buildBoundedDiffManifest, canEnableWriteMode, createGrantWorktree, validateWriteIsolation, worktreeSpecForGrant } from "@/lib/resident-write-isolation";

test("write launch requires a distinct isolated worktree and pending diff review", () => {
  const result = validateWriteIsolation({
    repositoryRoot: "C:/repos/app",
    worktreeRoot: "C:/repos/.oathlock-worktrees/grant-12345678",
    grantId: "grant-12345678",
    diffReviewState: "pending",
  });
  assert.equal(result.ok, true);
});

test("a grant gets a deterministic isolated worktree and branch", () => {
  const spec = worktreeSpecForGrant("C:/repos/app", "grant-12345678");
  assert.equal(spec.worktreeRoot.replaceAll("\\", "/"), "C:/repos/.oathlock-worktrees/grant-12345678");
  assert.equal(spec.branch, "oathlock/grant-12345678");
});

test("worktree creation invokes git without a shell and binds the grant branch", async () => {
  const calls: Array<{ file: string; args: string[]; cwd: string }> = [];
  const result = await createGrantWorktree({ repositoryRoot: "C:/repos/app", grantId: "grant-12345678", baseRef: "abc123" }, async (file, args, cwd) => {
    calls.push({ file, args, cwd });
    return { stdout: "", stderr: "" };
  });
  assert.equal(result.branch, "oathlock/grant-12345678");
  assert.deepEqual(calls[0]?.args, ["worktree", "add", "-b", "oathlock/grant-12345678", result.worktreeRoot, "abc123"]);
  assert.equal(calls[0]?.file, "git");
});

test("bounded diff manifests reject prohibited and out-of-scope files", () => {
  const manifest = buildBoundedDiffManifest({
    grantId: "grant-12345678",
    baseCommit: "a".repeat(40),
    headCommit: "b".repeat(40),
    allowedPaths: ["src/", "scripts/example.ts"],
    prohibitedPaths: ["src/secrets/"],
    changes: [
      { status: "M", path: "src/app.ts" },
      { status: "A", path: "src/secrets/key.ts" },
      { status: "M", path: "README.md" },
    ],
  });
  assert.equal(manifest.changedFiles.length, 3);
  assert.deepEqual(manifest.violations.map((v) => v.reason), ["prohibited_path", "outside_allowed_paths"]);
  assert.equal(manifest.reviewable, false);
});

test("write mode requires an approved matching manifest with no scope violations", () => {
  const clean = buildBoundedDiffManifest({
    grantId: "grant-12345678", baseCommit: "a".repeat(40), headCommit: "b".repeat(40),
    allowedPaths: ["src/"], prohibitedPaths: [], changes: [{ status: "M", path: "src/app.ts" }],
  });
  assert.equal(canEnableWriteMode({ manifest: clean, approval: { decision: "approved", manifestDigest: clean.digest } }), true);
  assert.equal(canEnableWriteMode({ manifest: clean, approval: { decision: "rejected", manifestDigest: clean.digest } }), false);
  assert.equal(canEnableWriteMode({ manifest: clean, approval: { decision: "approved", manifestDigest: "stale" } }), false);
});

test("write launch rejects shared roots, unscoped worktrees, and non-reviewable states", () => {
  assert.equal(validateWriteIsolation({ repositoryRoot: "C:/repos/app", worktreeRoot: "C:/repos/app", grantId: "grant-12345678", diffReviewState: "pending" }).ok, false);
  assert.equal(validateWriteIsolation({ repositoryRoot: "C:/repos/app", worktreeRoot: "C:/tmp/worktree", grantId: "grant-12345678", diffReviewState: "pending" }).ok, false);
  assert.equal(validateWriteIsolation({ repositoryRoot: "C:/repos/app", worktreeRoot: "C:/repos/.oathlock-worktrees/grant-12345678", grantId: "grant-12345678", diffReviewState: "approved" }).ok, false);
});
