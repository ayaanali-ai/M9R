/** Shared by the broker and the playback boundary. Never default to another speaker. */
export function voiceFor(agentId: unknown) {
  switch (agentId) {
    case "claude": return "zira";
    case "codex": return "david";
    case "opencode": return "bm_george";
    default: return undefined;
  }
}

// The rolling voice feed accepts speech only. Keep tool records and pixels in their evidence channels.
export function spoken(text:string){
  const payload=text.search(/(?:^|\n)\s*(?:\{|\[\s*\{)|\{\s*"(?:observation|elements|screenshot|uiaTree|controls)"\s*:/);
  return (payload<0?text:text.slice(0,payload))
    .replace(/data:image\/[\w+.-]+;base64,[\w+/=]+/gi,"")
    .replace(/```[^]*?```|`[^`]+`|(?:https?:\/\/|[A-Za-z]:[\\/]|[./~]+\/|\b\w+[\\/])\S+/g,"")
    .replace(/^[\s>*#•-]+/gm,"").replace(/[*_#`]/g,"").split(/(?<=[.!?])\s+/).slice(0,2).join(" ").trim().slice(0,500);
}
