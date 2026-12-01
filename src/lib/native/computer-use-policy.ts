/**
 * Deterministic owner-task boundary for actions that commit external state.
 * Labels from UIA, DOM, or OCR are untrusted observations; they can identify a
 * risky control, but only the owner's assigned task can authorize activating it.
 */
const COMMIT_VERBS = [
  /\b(?:submit|send|post|publish)\b/i,
  /\b(?:purchase|buy|pay|place\s+(?:the\s+)?order)\b/i,
  /\b(?:book|reserve)\b/i,
  /\b(?:delete|remove)\b/i,
  /\b(?:confirm|accept|sign)\b/i,
  /\btransfer\b/i,
];

function hasPositiveCommitIntent(goal: string, pattern: RegExp): boolean {
  for (const clause of goal.split(/[.!?;\n]+/)) {
    const match = pattern.exec(clause);
    if (!match || match.index === undefined) continue;
    const prefix = clause.slice(0, match.index);
    if (/\b(?:do\s+not|don't|never|without|avoid|not)\b(?:\W+\w+){0,4}\W*$/i.test(prefix)) continue;
    return true;
  }
  return false;
}

export function observedCommitPolicyError(ownerGoal: string | undefined, observedControlLabel: string | undefined): string | undefined {
  if (!observedControlLabel) return undefined;
  const commitClass = COMMIT_VERBS.find((pattern) => pattern.test(observedControlLabel));
  if (!commitClass) return undefined;
  if (ownerGoal && hasPositiveCommitIntent(ownerGoal, commitClass)) return undefined;
  return "The observed control would commit or send data, but the owner's task did not explicitly request that action. No input was sent.";
}
