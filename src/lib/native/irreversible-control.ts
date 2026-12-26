/**
 * Which on-screen controls wait for the owner: spending money, sending to other people, and deleting for good.
 * Everything else runs. This reads the label of one resolved control with a small phrase list. It never reads
 * task prose, page text or typed values, and a word that merely appears in a longer title does not count.
 */
export type IrreversibleEffect = "money" | "outside" | "destroy";
interface Phrase { effect: IrreversibleEffect; verbs: string[]; /** Words that may follow; absent allows any. */ objects?: string[]; /** The verb alone is not enough. */ needsObject?: true }

const list = (words: string) => words.split(" ");
const PHRASES: Phrase[] = [
  { effect: "money", verbs: ["checkout", "check out", "proceed to checkout"], objects: ["now"] },
  { effect: "money", verbs: ["buy", "purchase", "pay", "donate", "sell"], objects: list("now here item items with by card paypal invoice bill total balance deposit order all shares subscription plan license ticket tickets") },
  { effect: "money", verbs: ["order"], objects: list("now"), needsObject: true },
  { effect: "money", verbs: list("place submit complete confirm finalize finish"), objects: list("order purchase payment transfer bid trade booking reservation checkout"), needsObject: true },
  { effect: "money", verbs: list("send transfer withdraw wire"), objects: list("money funds payment cash"), needsObject: true },
  { effect: "money", verbs: ["refund", "issue refund"], objects: list("order payment customer now") },
  { effect: "outside", verbs: ["send", "schedule send"], objects: list("now later anyway message messages email mail reply text sms dm invite invites invitation invitations request comment file files photo photos everyone") },
  { effect: "outside", verbs: ["post"], objects: list("now anyway comment reply message tweet update answer review story all") },
  { effect: "outside", verbs: ["reply", "comment", "tweet"], objects: list("now") },
  { effect: "outside", verbs: ["publish"], objects: list("now anyway changes post page site website video article update app draft") },
  { effect: "outside", verbs: ["submit"], objects: list("now anyway application form answer answers assignment response request review feedback comment post test quiz exam ticket proposal claim report") },
  { effect: "outside", verbs: ["share"], objects: list("now post"), needsObject: true },
  { effect: "destroy", verbs: ["delete", "permanently delete", "erase", "wipe", "destroy", "uninstall", "factory reset"] },
  { effect: "destroy", verbs: ["empty"], objects: list("recycle bin trash spam junk deleted items folder"), needsObject: true },
  { effect: "destroy", verbs: ["format"], objects: list("disk drive volume partition usb card"), needsObject: true },
  { effect: "destroy", verbs: ["reset"], objects: list("pc computer device phone everything"), needsObject: true },
  { effect: "destroy", verbs: ["clear"], objects: list("browsing site data history everything"), needsObject: true },
  { effect: "destroy", verbs: ["close", "deactivate"], objects: list("account"), needsObject: true },
];
const FILLER = new Set(list("it this that these your my the a an selected"));
const PRICE = /[$€£¥₹]\s?\d|\b\d[\d.,]*\s?(?:usd|eur|gbp|cad|aud)\b/;
const NUMBER = /^(?:[$€£¥₹]?\d[\d.,]*|usd|eur|gbp|cad|aud)$/;
/** With a price on the same control, these commit money too: "Subscribe for $9.99/month". */
const PRICED = new Set(list("buy pay purchase order subscribe start upgrade renew donate add confirm continue tip send transfer charge refund reserve book join rent"));
/** Fields, tabs, titles and windows name content. Clicking one cannot complete an action. */
const NOT_A_COMMAND = new Set(list("edit document text textbox textarea input searchbox combobox window titlebar heading tab tabitem checkbox radio radiobutton"));

function phraseEffect(words: string[]): IrreversibleEffect | undefined {
  for (const { effect, verbs, objects, needsObject } of PHRASES) for (const verb of verbs) {
    const lead = verb.split(" ");
    if (!lead.every((word, index) => words[index] === word)) continue;
    const rest = words.slice(lead.length).filter((word) => !FILLER.has(word) && !NUMBER.test(word));
    if (needsObject && !rest.length) continue;
    if (!objects || rest.every((word) => objects.includes(word))) return effect;
  }
}

export function irreversibleControl(control: { role?: string; label?: string }): IrreversibleEffect | undefined {
  const role = control.role?.trim().toLowerCase().replace(/[\s_-]/g, "") ?? "";
  if (NOT_A_COMMAND.has(role)) return;
  // Shortcuts, counts, icons and text-direction marks are decoration around the command.
  const label = (control.label ?? "").toLowerCase().replace(/\([^)]*\)|\bctrl\b.*$/g, " ").replace(/[^\p{L}\p{N}$€£¥₹.,&'’/\s-]/gu, " ");
  const parts = label.split(/&|,(?!\d)|\band\b/).map((part) => part.split(/\s+/).map((word) => word.replace(/^[.'’/-]+|[.'’/-]+$/g, "")).filter(Boolean));
  if ((role === "hyperlink" || role === "link") && parts.flat().length > 3) return;
  for (const words of parts) {
    if (PRICED.has(words[0] ?? "") && PRICE.test(words.join(" ")) && !words.includes("off") && !words.includes("free")) return "money";
    const effect = phraseEffect(words);
    if (effect) return effect;
  }
}

/** Names the page gives the clicked element itself: its id and labelling attributes, plus a button's classes. Submitting a named form confirms it. */
export function selectorLabels(selector: string): string[] {
  const alternatives = selector.match(/(?:\[[^\]]*\]|[^,[])+/g) ?? [];
  if (alternatives.length > 1) return alternatives.flatMap(selectorLabels);
  const target = selector.replace(/\[[^\]]*\]/g, (attribute) => attribute.replace(/[\s>+~]/g, "\u0001")).split(/[\s>+~]+/).filter(Boolean).at(-1)?.replaceAll("\u0001", " ") ?? "";
  const bare = target.replace(/\[[^\]]*\]/g, "");
  const names = [...target.matchAll(/\[\s*(?:id|name|title|value|aria-label|data-[\w-]+)\s*[*^$~|]?=\s*["']?([^"'\]]+)/gi)].map((match) => match[1]!);
  names.push(...[...bare.matchAll(/#([\w-]+)/g)].map((match) => match[1]!));
  if (/^(?:button|input)\b/i.test(bare)) names.push(...[...bare.matchAll(/\.([\w-]+)/g)].map((match) => match[1]!));
  return names.map((name) => (/^form\b/i.test(bare) ? `confirm ${name}` : name).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").replace(/\b(?:btn|button|link|cta|js)\b/gi, " ").trim());
}
