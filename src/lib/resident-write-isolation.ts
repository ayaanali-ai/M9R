import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { relative, resolve } from "node:path";
import { promisify } from "node:util";

export type DiffReviewState = "pending" | "approved" | "rejected";
export type DiffChangeStatus = "A" | "M" | "D" | "R" | "C" | "T" | "U";

export interface BoundedDiffManifest {
  version: "oathlock.diff-manifest.v1";
  grantId: string;
  baseCommit: string;
  headCommit: string;
  changedFiles: Array<{ status: DiffChangeStatus; path: string }>;
  violations: Array<{ path: string; reason: "prohibited_path" | "outside_allowed_paths" }>;
  reviewable: boolean;
  digest: string;
}

function grantId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9._:-]{8,100}$/.test(value)) throw new Error("Grant id is invalid.");
}

function cleanRepoPath(value: string): string {
  const path = value.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!path || path.startsWith("/") || path.includes("../") || /^[a-zA-Z]:/.test(path)) throw new Error("Changed file path is invalid.");
  return path;
}

function matchesScope(path: string, scope: string): boolean {
  const normalized = cleanRepoPath(scope).replace(/\/$/, "");
  return path === normalized || path.startsWith(`${normalized}/`);
}

export function worktreeSpecForGrant(repositoryRoot: string, value: unknown): { worktreeRoot: string; branch: string } {
  grantId(value);
  const safe = value.replace(/[^a-zA-Z0-9._-]/g, "-");
  return { worktreeRoot: resolve(repositoryRoot, "..", ".oathlock-worktrees", value), branch: `oathlock/${safe}` };
}

type GitExecutor = (file: string, args: string[], cwd: string) => Promise<{ stdout: string; stderr: string }>;
const executeGit: GitExecutor = async (file, args, cwd) => promisify(execFile)(file, args, { cwd, windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 });

export async function createGrantWorktree(input: { repositoryRoot: string; grantId: unknown; baseRef: string }, executor: GitExecutor = executeGit) {
  const repositoryRoot = resolve(input.repositoryRoot);
  const spec = worktreeSpecForGrant(repositoryRoot, input.grantId);
  if (!/^[a-zA-Z0-9._\/-]{1,200}$/.test(input.baseRef) || input.baseRef.startsWith("-")) throw new Error("Base ref is invalid.");
  await executor("git", ["worktree", "add", "-b", spec.branch, spec.worktreeRoot, input.baseRef], repositoryRoot);
  return spec;
}

export function buildBoundedDiffManifest(input: {
  grantId: unknown; baseCommit: string; headCommit: string; allowedPaths: string[]; prohibitedPaths: string[];
  changes: Array<{ status: DiffChangeStatus; path: string }>;
}): BoundedDiffManifest {
  grantId(input.grantId);
  if (!/^[a-f0-9]{40,64}$/i.test(input.baseCommit) || !/^[a-f0-9]{40,64}$/i.test(input.headCommit)) throw new Error("Diff commit is invalid.");
  if (!Array.isArray(input.allowedPaths) || input.allowedPaths.length === 0) throw new Error("Allowed paths are required.");
  if (input.changes.length > 500) throw new Error("Diff manifest exceeds the 500 file limit.");
  const changedFiles = input.changes.map((change) => ({ status: change.status, path: cleanRepoPath(change.path) }));
  const violations: BoundedDiffManifest["violations"] = [];
  for (const { path } of changedFiles) {
    if (input.prohibitedPaths.some((scope) => matchesScope(path, scope))) violations.push({ path, reason: "prohibited_path" });
    else if (!input.allowedPaths.some((scope) => matchesScope(path, scope))) violations.push({ path, reason: "outside_allowed_paths" });
  }
  const canonical = JSON.stringify({ version: "oathlock.diff-manifest.v1", grantId: input.grantId, baseCommit: input.baseCommit, headCommit: input.headCommit, changedFiles, violations });
  return { version: "oathlock.diff-manifest.v1", grantId: input.grantId, baseCommit: input.baseCommit, headCommit: input.headCommit, changedFiles, violations, reviewable: violations.length === 0, digest: createHash("sha256").update(canonical).digest("hex") };
}

export function canEnableWriteMode(input: { manifest: BoundedDiffManifest; approval: { decision: DiffReviewState; manifestDigest: string } | null }): boolean {
  return input.manifest.reviewable && input.approval?.decision === "approved" && input.approval.manifestDigest === input.manifest.digest;
}

function inside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !rel.includes(":") && !rel.startsWith("/") && !rel.startsWith("\\");
}

export function validateWriteIsolation(input: {
  repositoryRoot: unknown;
  worktreeRoot: unknown;
  grantId: unknown;
  diffReviewState: unknown;
}): { ok: boolean; reason: string | null } {
  if (typeof input.repositoryRoot !== "string" || typeof input.worktreeRoot !== "string") return { ok: false, reason: "invalid_root" };
  if (typeof input.grantId !== "string" || !/^[a-zA-Z0-9._:-]{8,100}$/.test(input.grantId)) return { ok: false, reason: "invalid_grant" };
  if (input.diffReviewState !== "pending") return { ok: false, reason: "diff_review_not_pending" };
  const repositoryRoot = resolve(input.repositoryRoot);
  const worktreeRoot = resolve(input.worktreeRoot);
  const worktreeParent = resolve(repositoryRoot, "..", ".oathlock-worktrees");
  if (!inside(worktreeParent, worktreeRoot)) return { ok: false, reason: "worktree_outside_isolation_root" };
  if (!worktreeRoot.endsWith(input.grantId)) return { ok: false, reason: "worktree_not_bound_to_grant" };
  return { ok: true, reason: null };
}
