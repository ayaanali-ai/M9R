/** Shared by the broker and the playback boundary. Never default to another speaker. */
export function voiceFor(agentId: unknown) {
  switch (agentId) {
    case "claude": return "af_heart";
    case "codex": return "am_adam";
    case "opencode": return "bm_george";
    default: return undefined;
  }
}
