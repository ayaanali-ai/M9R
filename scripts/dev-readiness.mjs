export function devReady(signals,boot,identity){
  return !!boot.expected&&boot.expected===boot.buildId&&!!boot.claude&&boot.claude!=="default"&&
    !!boot.codex&&boot.codex!=="gpt-6.3-astra"&&signals.has("codex-mcp-warm")&&signals.has("claude-mcp-warm")&&
    boot.sessions===true&&boot.overlay===true&&identity===true;
}
