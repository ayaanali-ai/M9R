/**
 * Enforces docs/CHATTER_MESSAGE_TEMPLATE_RULES.md on the text an agent-to-agent message shows
 * the owner in the pill's thread. This only ever touches the DISPLAY copy -- the underlying
 * `m9r_team_message` summary, used for actual coordination, is never altered by this module.
 * A agent that writes a sloppy or log-shaped line should still have its message delivered; the
 * owner should just never have to read the raw version of it.
 */

/** Raw, internal-looking content that must never reach the owner's thread verbatim. */
const RAW_LOOKING = [
  /[A-Za-z]:\\[^\s]+|(?:^|[\s(])\/(?:[\w.-]+\/)+[\w.-]+/, // Windows or POSIX file path
  /\bat\s+[\w$.<>]+\s*\([^)]*:\d+:\d+\)/, // "at foo.bar (file.ts:12:34)" stack-trace frame
  /^\s*[{[][\s\S]*[}\]]\s*$/, // a bare JSON object/array as the whole message
  /\b(?:m9r_\w+|stdout|stderr|exit code \d+)\b/i, // tool-call/process-output vocabulary
] as const;

/** Narrating intent instead of reporting what happened -- the template rules ban this outright. */
const INTENT_PREFIX = /^\s*(?:i'?m going to|i will now|let me|i'?ll now)\b[\s,:-]*/i;

function firstSentence(text: string): string {
  const match = /^[\s\S]*?[.!?](?=\s|$)/.exec(text);
  return (match ? match[0] : text).trim();
}

/**
 * Returns the text to show in the owner's thread for one agent-to-agent message, or `undefined`
 * when the content is raw/internal-shaped and has nothing left worth displaying after cleanup --
 * the caller should fall back to a neutral notice ("sent a message to @x") rather than show it.
 */
export function formatA2aThreadText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (RAW_LOOKING.some((pattern) => pattern.test(trimmed))) return undefined;
  const deIntent = trimmed.replace(INTENT_PREFIX, "");
  const sentence = firstSentence(deIntent || trimmed);
  const clipped = sentence.length > 200 ? `${sentence.slice(0, 199).trimEnd()}…` : sentence;
  return clipped || undefined;
}
