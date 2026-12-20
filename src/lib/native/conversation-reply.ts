import type { ManagedProviderEvent } from "./managed-provider-contract";

export function conversationPrompt(handle: string, instruction: string): string {
  return [
    `You are @${handle}. Reply in text here only, naturally in the first person singular. Speak directly, without speaker labels or a script.`,
    "Each agent answers independently. Never invent another agent's reply, speak for the group or sign for anyone else.",
    "A named audience is not a destination. Do not use tools, contact peers, publish, or resume previous work. Ask if an action is unclear.",
    "", instruction,
  ].join("\n");
}

// A provider can still return a transcript. Keep only its explicitly attributed
// block, never the preamble, a peer's line, or a generated replacement.
function ownWords(raw: string, self: string, roster: Set<string>): string {
  const labels = [...raw.matchAll(/(?:^|(?<=[.!?])[ \t]+)[ \t]*(?:[-*>] )?(?:\*\*|__)?@?([\w.-]+)(?:\*\*|__)?(?:[:：]|[ \t]+[-–—])(?:\*\*|__)?[ \t]*/gm)]
    .filter(match => roster.has(match[1]!.toLowerCase()));
  const index = labels.findIndex(match => match[1]!.toLowerCase() === self);
  if (labels.length && index < 0) return "";
  const label = labels[index];
  const block = label ? raw.slice(label.index + label[0].length, labels[index + 1]?.index) : raw;
  // Drop collective claims as whole sentences. Never rewrite them into personal claims.
  const text = block.trim().split(/(?<=[.!?])(?=\s)|(?<=\n)/).filter(sentence => {
    const [first, and, last] = sentence.trimStart().toLowerCase().replace(/[*_@]/g, "").split(/\s+/);
    if (/^we\b/.test(first!)) return false;
    return !(and === "and" && ((first === "i" && roster.has(last!)) || (last === "i" && roster.has(first!))));
  }).join("").trim();
  // Only strip a greeting's trailing group signature. Preserve direct mentions
  // and factual references such as "I got feedback from Claude and Codex".
  if (!/^(?:hi|hey|hello|greetings)\b/i.test(text)) return text;
  const from = text.toLowerCase().lastIndexOf(" from ");
  if (from < 0) return text;
  const signature = text.slice(from + 6).replace(/[^\p{L}\p{N}_]+$/u, "");
  const names = signature.toLowerCase().split(/[\s,&]+/).filter(n => n && n !== "and").map(n => n.replace(/^@/, ""));
  return names.length > 1 && names.includes(self) && names.every(n => roster.has(n))
    ? text.slice(0, from) + text.slice(from + 6 + signature.length) : text;
}

/** Conversation drafts have no reliable speaker boundaries until completion. */
export function conversationReply(handle: string, peers: string[]) {
  const roster = new Set([handle, ...peers].map(name => name.toLowerCase()));
  let draft = "";
  return {
    preview:()=>ownWords(draft,handle.toLowerCase(),roster),
    append(event: Extract<ManagedProviderEvent, { kind: "text" }>) {
      draft = (event.delta ? draft + event.text : event.text).slice(0, 32_768);
    },
    finish(event: Extract<ManagedProviderEvent, { kind: "result" }>) {
      const text = ownWords(event.text.trim() || draft, handle.toLowerCase(), roster);
      return text ? { ...event, text } : { ...event, isError: true, text: "No reply in the agent's own voice." };
    },
  };
}
