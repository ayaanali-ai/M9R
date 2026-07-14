import { isAbsolute, resolve } from "node:path";
import { executeProviderLaunch, type ProviderExecutionMode } from "@/lib/resident-provider-adapters";

export interface ResidentProfile {
  apiUrl: string;
  token: string;
  provider: "codex" | "claude-code";
  instanceKey: string;
  repositoryBindingId: string;
  repositoryRoot: string;
  capabilities: string[];
  executionMode: ProviderExecutionMode;
  heartbeatSequence: number;
}

export function updateResidentProfileSequence(
  config: unknown,
  profileName: string,
  nextSequence: number,
): { profiles: Array<Record<string, unknown>> } {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Resident config is invalid.");
  const profiles = (config as { profiles?: unknown }).profiles;
  if (!Array.isArray(profiles)) throw new Error("Resident profiles are invalid.");
  let found = false;
  const updated = profiles.map((profile) => {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) return profile as Record<string, unknown>;
    const row = profile as Record<string, unknown>;
    if (row.name !== profileName) return { ...row };
    found = true;
    const currentSequence = Number.isSafeInteger(row.heartbeatSequence) ? Number(row.heartbeatSequence) : 0;
    if (!Number.isSafeInteger(nextSequence) || nextSequence <= currentSequence) {
      throw new Error("Resident heartbeat sequence must advance monotonically.");
    }
    return { ...row, heartbeatSequence: nextSequence };
  });
  if (!found) throw new Error(`Resident profile ${profileName} was not found.`);
  return { ...(config as Record<string, unknown>), profiles: updated } as { profiles: Array<Record<string, unknown>> };
}

export function validateResidentProfile(input: unknown): { ok: boolean; reason: string | null; profile: ResidentProfile | null } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, reason: "invalid_profile", profile: null };
  const row = input as Record<string, unknown>;
  const apiUrl = typeof row.apiUrl === "string" ? row.apiUrl.trim().replace(/\/+$/, "") : "";
  const token = typeof row.token === "string" ? row.token.trim() : "";
  const provider = row.provider === "codex" || row.provider === "claude-code" ? row.provider : null;
  const instanceKey = typeof row.instanceKey === "string" ? row.instanceKey.trim() : "";
  const repositoryBindingId = typeof row.repositoryBindingId === "string" ? row.repositoryBindingId.trim() : "";
  const repositoryRoot = typeof row.repositoryRoot === "string" ? row.repositoryRoot.trim() : "";
  const executionMode = row.executionMode === "read_only" || row.executionMode === "workspace_write" ? row.executionMode : null;
  const heartbeatSequence = Number.isSafeInteger(row.heartbeatSequence) && Number(row.heartbeatSequence) >= 0 ? Number(row.heartbeatSequence) : 0;
  if (!/^https:\/\//.test(apiUrl) && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(apiUrl)) return { ok: false, reason: "invalid_api_url", profile: null };
  if (token.length < 16 || token.length > 500) return { ok: false, reason: "invalid_token", profile: null };
  if (!provider || !/^[a-zA-Z0-9._:-]{8,100}$/.test(instanceKey) || !/^[a-zA-Z0-9._:-]{8,100}$/.test(repositoryBindingId)) return { ok: false, reason: "invalid_binding", profile: null };
  if (!repositoryRoot || !isAbsolute(repositoryRoot)) return { ok: false, reason: "repository_root_must_be_absolute", profile: null };
  if (executionMode === "workspace_write") return { ok: false, reason: "workspace_write_requires_isolation", profile: null };
  if (!Array.isArray(row.capabilities) || row.capabilities.length > 25) return { ok: false, reason: "invalid_capabilities", profile: null };
  const capabilities = row.capabilities.map((value) => typeof value === "string" ? value.trim() : "");
  if (capabilities.some((value) => !value || value.length > 100) || !executionMode) return { ok: false, reason: "invalid_capabilities", profile: null };
  return { ok: true, reason: null, profile: { apiUrl, token, provider, instanceKey, repositoryBindingId, repositoryRoot: resolve(repositoryRoot), capabilities: [...new Set(capabilities)], executionMode, heartbeatSequence } };
}

type ExecuteLaunch = typeof executeProviderLaunch;

async function request(fetchFn: typeof fetch, profile: ResidentProfile, path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetchFn(`${profile.apiUrl}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${profile.token}`, "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { /* body stays opaque */ }
  if (!response.ok) throw new Error(`OathLock resident request failed with HTTP ${response.status}.`);
  return body;
}

export async function runResidentCycle(profileInput: ResidentProfile | Omit<ResidentProfile, "heartbeatSequence">, deps: {
  fetch?: typeof fetch;
  executeLaunch?: ExecuteLaunch;
  signal?: AbortSignal;
} = {}): Promise<{ claimed: number; returned: number; failed: number; heartbeatSequence: number }> {
  const checked = validateResidentProfile(profileInput);
  if (!checked.ok || !checked.profile) throw new Error(`Invalid resident profile: ${checked.reason}.`);
  const profile = checked.profile;
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const executeLaunch = deps.executeLaunch ?? executeProviderLaunch;
  const registration = await request(fetchFn, profile, "/api/agent/resident/register", { method: "POST", body: JSON.stringify({
    protocolVersion: "oathlock.resident-launch.v1", instanceKey: profile.instanceKey,
    provider: profile.provider, capabilities: profile.capabilities,
  }) });
  const serverSequence = Number(registration.heartbeatSequence);
  const heartbeatSequence = Math.max(
    profile.heartbeatSequence,
    Number.isSafeInteger(serverSequence) && serverSequence >= 0 ? serverSequence : 0,
  ) + 1;
  await request(fetchFn, profile, "/api/agent/resident/heartbeat", { method: "POST", body: JSON.stringify({ instanceKey: profile.instanceKey, sequence: heartbeatSequence }) });
  const queue = await request(fetchFn, profile, `/api/agent/resident/grants?instance_key=${encodeURIComponent(profile.instanceKey)}`);
  const grants = Array.isArray(queue.grants) ? queue.grants.filter((grant): grant is Record<string, unknown> => Boolean(grant) && typeof grant === "object" && !Array.isArray(grant)) : [];
  let claimed = 0, returned = 0, failed = 0;
  for (const grant of grants) {
    if (grant.provider !== profile.provider || grant.repository_binding_id !== profile.repositoryBindingId || typeof grant.id !== "string") continue;
    const claim = await request(fetchFn, profile, `/api/agent/resident/grants/${encodeURIComponent(grant.id)}/claim`, { method: "POST", body: JSON.stringify({ instanceKey: profile.instanceKey }) });
    const claimSequence = Number(claim.sequence);
    if (!Number.isSafeInteger(claimSequence) || claimSequence < 1) throw new Error("OathLock returned an invalid claim sequence.");
    claimed++;
    const outcome = await executeLaunch({
      provider: profile.provider,
      firstSequence: claimSequence + 1,
      signal: deps.signal,
      grant: {
        grantId: grant.id,
        repositoryRoot: profile.repositoryRoot,
        task: typeof grant.task === "string" ? grant.task : "",
        allowedPaths: Array.isArray(grant.allowed_paths) ? grant.allowed_paths as string[] : [],
        prohibitedPaths: Array.isArray(grant.prohibited_paths) ? grant.prohibited_paths as string[] : [],
        maxDurationMs: Number(grant.max_duration_ms),
        executionMode: profile.executionMode,
      },
    }, {
      recordEvent: async (event) => { await request(fetchFn, profile, `/api/agent/resident/grants/${encodeURIComponent(grant.id as string)}/events`, { method: "POST", body: JSON.stringify({ instanceKey: profile.instanceKey, ...event }) }); },
    });
    if (outcome.status === "returned") returned++; else failed++;
  }
  return { claimed, returned, failed, heartbeatSequence };
}
