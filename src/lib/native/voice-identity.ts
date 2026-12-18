/** Shared by the broker and the playback boundary. Never default to another speaker. */
export function voiceFor(agentId: unknown) {
  switch (agentId) {
    case "claude": return "zira";
    case "codex": return "david";
    case "opencode": return "bm_george";
    default: return undefined;
  }
}
