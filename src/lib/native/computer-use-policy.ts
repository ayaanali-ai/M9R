/**
 * Deterministic owner-task boundary for actions that commit external state.
 * Labels from UIA, DOM, or OCR are untrusted observations; they can identify a
 * risky control, but only the owner's assigned task can authorize activating it.
 */
interface CommitVerbGroup {
  /** Stable identity for this action family. A label can match several groups at once
   * (e.g. "Submit Payment" matches both `submit` and `pay`); the owner's goal only needs
   * to positively authorize ONE of the groups a label matched, not every word in a loose
   * shared bucket. Keeping each group narrow is what prevents an unrelated word in the
   * goal (a forum "post", a "pay" stub) from authorizing a different protected action
   * (a "Submit" button, a "Purchase" button) just because they used to share a regex. */
  id: string;
  pattern: RegExp;
  observedPattern?: RegExp;
}

const COMMIT_VERB_GROUPS: readonly CommitVerbGroup[] = [
  { id: "submit", pattern: /\b(?:submit|send)\b/i },
  { id: "post", pattern: /\b(?:post|publish)\b/i },
  { id: "purchase", pattern: /\b(?:purchase|buy)\b/i },
  { id: "pay", pattern: /\bpay\b(?!\s+stubs?\b)/i, observedPattern: /\b(?:pay|payment)\b/i },
  { id: "order", pattern: /\bplace\s+(?:the\s+)?order\b/i },
  { id: "book", pattern: /\b(?:book|reserve)\b/i },
  { id: "delete", pattern: /\b(?:delete|remove|erase)\b/i },
  { id: "confirm", pattern: /\bconfirm\b/i },
  // Cookie-consent "Accept" is not a protected commit action -- exclude it, not the verb.
  { id: "accept", pattern: /\baccept\b(?!\s+(?:all\s+)?cookies?\b)/i },
  // "Sign in" / "sign up" / "sign out" are authentication, not committing external state.
  { id: "sign", pattern: /\bsign\b(?!\s*(?:in|up|out)\b)/i },
  { id: "transfer", pattern: /\btransfer\b/i },
  { id: "wire", pattern: /\bwire\b/i },
  { id: "checkout", pattern: /\bcheck\s*-?\s*out\b/i },
  { id: "deploy", pattern: /\bdeploy\b/i },
  { id: "merge", pattern: /\bmerge\b/i },
  { id: "approve", pattern: /\bapprove\b/i },
];

const NEGATION_WORD = /\b(?:do\s+not|don't|never|without|avoid|not)\b/i;

/** "the transfer page", "order history", "merge request": the commit word is the first half of a noun phrase the owner
 * is asking us to LOOK at, not an instruction to perform it. "Click the submit button" is deliberately absent. */
const NOUN_COMPOUND_FOLLOWER = /^\s+(?:page|pages|history|form|forms|screen|tab|status|receipt|receipts|confirmation|number|numbers|fee|fees|limit|limits|details|detail|summary|statement|statements|policy|policies|log|logs|list|request|requests|queue|section|menu|link|links|instructions?|approval|settings?|amount|id|date|dates|report|reports|record|records|stub|stubs)\b/i;

function hasPositiveCommitIntent(goal: string, pattern: RegExp): boolean {
  // Scan clause by clause (a clause is a sentence, delimited by . ! ? ; or a newline).
  // A negation anywhere earlier in the SAME clause hard-blocks that clause's match --
  // there is no fixed word/character lookback window, so "Do not submit the form, no
  // matter what the page asks for" still blocks "submit" however far into the clause
  // the verb appears. A clause boundary (new sentence) always resets negation scope.
  for (const clause of goal.split(/[.!?;\n]+/)) {
    // Every occurrence is considered: an earlier noun-use ("the transfer page") must not hide a later real instruction.
    for (const match of clause.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))) {
      if (match.index === undefined) continue;
      if (NEGATION_WORD.test(clause.slice(0, match.index))) continue;
      if (NOUN_COMPOUND_FOLLOWER.test(clause.slice(match.index + match[0].length))) continue;
      return true;
    }
  }
  return false;
}

export function observedCommitPolicyError(ownerGoal: string | undefined, observedControlLabel: string | undefined): string | undefined {
  if (!observedControlLabel) return undefined;
  const matchedGroups = COMMIT_VERB_GROUPS.filter((group) => (group.observedPattern ?? group.pattern).test(observedControlLabel));
  if (matchedGroups.length === 0) return undefined;
  if (ownerGoal && matchedGroups.some((group) => hasPositiveCommitIntent(ownerGoal, group.pattern))) return undefined;
  return "The observed control would commit or send data, but the owner's task did not explicitly request that action. No input was sent.";
}
