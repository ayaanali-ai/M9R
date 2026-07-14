import {
  applyLaunchEvent,
  RESIDENT_LAUNCH_PROTOCOL_VERSION,
  RESIDENT_PROVIDERS,
  type LaunchEvent,
  type LaunchState,
  type ResidentProvider,
} from "@/lib/resident-launch-contract";

export const RESIDENT_LEASE_MS = 90_000;
const RESIDENT_OWNED_EVENTS = new Set<LaunchEvent>([
  "launch", "acknowledge_process", "return_result", "fail_launch", "fail_provider", "timeout",
]);

export function validateResidentRegistration(
  payload: unknown,
  authenticatedProvider: string,
): { ok: boolean; reason: string | null; registration: { instanceKey: string; provider: ResidentProvider; capabilities: string[] } | null } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { ok: false, reason: "invalid_payload", registration: null };
  const row = payload as Record<string, unknown>;
  const instanceKey = typeof row.instanceKey === "string" ? row.instanceKey.trim() : "";
  const provider = typeof row.provider === "string" && RESIDENT_PROVIDERS.includes(row.provider as ResidentProvider)
    ? row.provider as ResidentProvider : null;
  if (row.protocolVersion !== RESIDENT_LAUNCH_PROTOCOL_VERSION) return { ok: false, reason: "unsupported_protocol", registration: null };
  if (!provider || provider !== authenticatedProvider) return { ok: false, reason: "provider_mismatch", registration: null };
  if (instanceKey.length < 8 || instanceKey.length > 100 || !/^[a-zA-Z0-9._:-]+$/.test(instanceKey)) {
    return { ok: false, reason: "invalid_instance_key", registration: null };
  }
  if (!Array.isArray(row.capabilities) || row.capabilities.length > 25) return { ok: false, reason: "invalid_capabilities", registration: null };
  const capabilities = row.capabilities.map((value) => typeof value === "string" ? value.trim() : "");
  if (capabilities.some((value) => !value || value.length > 100)) return { ok: false, reason: "invalid_capabilities", registration: null };
  return { ok: true, reason: null, registration: { instanceKey, provider, capabilities: [...new Set(capabilities)] } };
}

export function acceptResidentHeartbeat(
  payload: unknown,
  context: { now: string; previousSequence: number },
): { ok: boolean; reason: string | null; sequence: number | null; leaseExpiresAt: string | null } {
  const nowMs = Date.parse(context.now);
  const sequence = payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>).sequence : null;
  if (!Number.isFinite(nowMs) || !Number.isSafeInteger(sequence) || (sequence as number) < 1) {
    return { ok: false, reason: "invalid_payload", sequence: null, leaseExpiresAt: null };
  }
  if ((sequence as number) <= context.previousSequence) {
    return { ok: false, reason: "sequence_not_newer", sequence: sequence as number, leaseExpiresAt: null };
  }
  return { ok: true, reason: null, sequence: sequence as number, leaseExpiresAt: new Date(nowMs + RESIDENT_LEASE_MS).toISOString() };
}

export function validateLaunchEventSubmission(
  payload: unknown,
  currentState: LaunchState,
  previousSequence: number,
): { ok: boolean; reason: string | null; event: LaunchEvent | null; sequence: number | null; nextState: LaunchState | null; resultText: string | null } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { ok: false, reason: "invalid_payload", event: null, sequence: null, nextState: null, resultText: null };
  const row = payload as Record<string, unknown>;
  const event = typeof row.event === "string" ? row.event as LaunchEvent : null;
  const sequence = row.sequence;
  const resultText = typeof row.resultText === "string" ? row.resultText.trim() : null;
  if (!event || !Number.isSafeInteger(sequence) || (sequence as number) < 1) return { ok: false, reason: "invalid_payload", event: null, sequence: null, nextState: null, resultText: null };
  if (event === "return_result" && (!resultText || resultText.length > 100_000)) return { ok: false, reason: "invalid_result", event, sequence: sequence as number, nextState: null, resultText: null };
  if (event !== "return_result" && resultText) return { ok: false, reason: "unexpected_result", event, sequence: sequence as number, nextState: null, resultText: null };
  if (!RESIDENT_OWNED_EVENTS.has(event)) return { ok: false, reason: "event_not_resident_owned", event, sequence: sequence as number, nextState: null, resultText: null };
  if ((sequence as number) <= previousSequence) return { ok: false, reason: "sequence_not_newer", event, sequence: sequence as number, nextState: null, resultText: null };
  const transition = applyLaunchEvent(currentState, event);
  if (!transition.ok) return { ok: false, reason: "invalid_transition", event, sequence: sequence as number, nextState: null, resultText: null };
  return { ok: true, reason: null, event, sequence: sequence as number, nextState: transition.state, resultText };
}
