import {readFileSync,statSync} from "node:fs";
import {join} from "node:path";

export const TASK_STAGE_POLICY_FILE = "task-stage-policy.json";
export type TaskStageAccessMode = "full" | "scoped" | "request";
export const ACCESS_MODES: readonly TaskStageAccessMode[] = ["full", "scoped", "request"];

type TaskStagePolicy = { handles: string[]; controlHandles?: string[]; modes?: Record<string, TaskStageAccessMode> };
// This is read synchronously on every single stage input action (click, type,
// drag, scroll, ...), not just occasionally -- an uncached readFileSync +
// JSON.parse on every action is the same class of bug as local-store.ts's
// readState() before its mtime+size cache fix earlier this session. The
// policy is owner-written and changes rarely, so cache it keyed by an
// mtime+size fingerprint and only re-read/re-parse when the file actually
// changed. The returned object is read-only everywhere it is used (property
// reads and .includes() checks, never mutated), so it is safe to hand back
// the same cached object on a hit.
let cachedTaskStagePolicyRoot: string | undefined;
let cachedTaskStagePolicyFingerprint: string | undefined;
let cachedTaskStagePolicy: TaskStagePolicy | undefined;

/** Owner-written policy. A task approval alone never grants computer access. */
export function readTaskStagePolicy(root: string): TaskStagePolicy {
  const file = join(root, TASK_STAGE_POLICY_FILE);
  let stat: ReturnType<typeof statSync>;
  try { stat = statSync(file); }
  catch {
    cachedTaskStagePolicyRoot = undefined;
    cachedTaskStagePolicyFingerprint = undefined;
    cachedTaskStagePolicy = undefined;
    return { handles: [] };
  }
  const fingerprint = `${stat.mtimeMs}:${stat.size}`;
  if (cachedTaskStagePolicyRoot === root && cachedTaskStagePolicyFingerprint === fingerprint && cachedTaskStagePolicy) {
    return cachedTaskStagePolicy;
  }
  const raw = readFileSync(file, "utf8");
  if (Buffer.byteLength(raw) > 4096) throw new Error("Stage permission settings exceed their size limit.");
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid stage permission settings.");
  const policy = value as { version?: unknown; handles?: unknown; controlHandles?: unknown; modes?: unknown };
  if (policy.version !== 1 || !Array.isArray(policy.handles) || policy.handles.length > 16
    || policy.handles.some((handle) => typeof handle !== "string" || !/^[a-z0-9_-]{1,40}$/.test(handle))) {
    throw new Error("Invalid stage permission settings.");
  }
  const handles = [...new Set(policy.handles as string[])];
  if (policy.controlHandles !== undefined && (!Array.isArray(policy.controlHandles) || policy.controlHandles.length > 16
    || policy.controlHandles.some((handle) => typeof handle !== "string" || !handles.includes(handle)))) throw new Error("Invalid stage control permissions.");
  let modes: Record<string, TaskStageAccessMode> | undefined;
  if (policy.modes !== undefined) {
    if (!policy.modes || typeof policy.modes !== "object" || Array.isArray(policy.modes)
      || Object.keys(policy.modes).length > 16
      || Object.entries(policy.modes).some(([handle, mode]) => !handles.includes(handle) || !ACCESS_MODES.includes(mode as TaskStageAccessMode))) {
      throw new Error("Invalid stage access modes.");
    }
    modes = { ...(policy.modes as Record<string, TaskStageAccessMode>) };
  }
  return { handles, ...(Array.isArray(policy.controlHandles) && policy.controlHandles.length ? { controlHandles: [...new Set(policy.controlHandles as string[])] } : {}), ...(modes && Object.keys(modes).length ? { modes } : {}) };
}
