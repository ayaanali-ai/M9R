import { redactSecrets, type LogicalTaskContext, type Task } from "./inbox-core";

const bounded = (value: string, limit: number) => redactSecrets(value).slice(0, limit);
const wasClipped = (value: string, limit: number) => redactSecrets(value).length > limit;

/** Shared with m9r_result's own tool description (mcp-server.ts) and every provider turn
 * prompt. A task having many parts is never by itself a reason to end the turn early. */
export const COMPLETION_DISCIPLINE =
  "If the broker recorded verified completion, stop. Otherwise report the actual outcome with m9r_result. A task having many parts or steps is never by "
  + "itself a reason to stop -- keep working through every part of the request in this same "
  + "turn. Use completion.status='incomplete' with the actual remaining requirements only when "
  + "something genuinely prevents continuing right now (an owner decision is needed, the next "
  + "step is destructive or ambiguous, or a hard error blocks it) and say exactly what that "
  + "blocker is. Ending the provider turn alone never completes M9R work, and is never itself "
  + "evidence you were blocked.";

function directiveText(text: string): string {
  // Pill messages may include the recipient mention in the task body. Strip
  // that routing prefix before deciding whether the owner explicitly meant to
  // continue paused work; otherwise "@codex continue" is misread as new work.
  return text.trim().replace(/^(?:@[\w-]+[\s,:]*)+/, "").trim();
}

/** Bind a named correction only to an exact subject in the active owner instruction. */
export function correctsActiveSubject(text: string, activeGoal?: string): boolean {
  if (!activeGoal) return false;
  const line = directiveText(text).split("\n", 1)[0]!.toLowerCase();
  const prefix = "correction for ";
  const end = line.indexOf(":");
  if (!line.startsWith(prefix) || end <= prefix.length || !line.slice(end + 1).trim()) return false;
  const words = (s: string) => " " + s.trim().replace(/\s+/g, " ") + " ";
  return words(directiveText(activeGoal).split("\n", 1)[0]!.toLowerCase()).includes(words(line.slice(prefix.length, end)));
}

export function isLogicalContinuation(text: string): boolean {
  const trimmed = directiveText(text);
  // The strict "continue/resume [task/work]" grammar missed ordinary natural
  // follow-ups that mean the same thing -- "try that again", "finish the
  // remaining steps", "keep going", "pick up where you left off" -- which
  // then lost their carried-forward remainingWork/priorOutcome purely
  // because of phrasing, not because the owner meant something different.
  if (/^(?:continue|resume)\b/i.test(trimmed)) return true;
  return /^(?:keep going|keep on|carry on|go on|pick up where (?:you|it) left off|finish (?:the\s+)?(?:remaining|rest of the)\s*(?:steps|work|task)?|try (?:that|it) again|(?:please\s+)?retry|where were (?:you|we))\b/i.test(trimmed);
}

export function isExplicitNewWork(text: string): boolean {
  return /^(?:new\s+(?:task|work)|(?:start|begin)\s+(?:a\s+)?new\s+(?:task|work)|separate\s+task)\b/i.test(directiveText(text));
}

/** A paused task is reused only when the owner explicitly continues or redirects it. */
export function shouldReusePausedTask(text: string): boolean {
  const trimmed = directiveText(text);
  if (!trimmed || isExplicitNewWork(trimmed)) return false;
  if (isLogicalContinuation(trimmed)) return true;
  return /^(?:no\b|nope\b|actually\b|instead\b|rather\b|change (?:that|the plan)\b|redirect\b|don't\s+do\b|do\s+not\s+do\b|stop\s+and\s+(?:do|go)\b|scratch\s+that\b|forget\s+that\b)/i.test(trimmed)
    || /\b(?:instead of|change the plan to|replace that with|do this instead)\b/i.test(trimmed);
}

export type OwnerTurnIntent = "work" | "steer" | "conversation";

export function ownerInstruction(text: string): string {
  return directiveText(text).replace(/^(?:(?:and|&)\s+@[\w.-]+[\s,:]*)+/i, "");
}

const filler = "no|nope|oh|uh|um|hey|ok|okay|please|actually|just|sorry|now";
const hold = "(?:wait|hold on|hold up|hang on)(?: (?:a|one) (?:sec|second|moment|minute))?";
const drop = "(?:stop|cancel|abort|never ?mind|forget)(?: (?:that|it|this|(?:the |this |current )*task))?";
const controlOnly = new RegExp(`^(?:(?:${filler}|${hold}|${drop})(?: |$))+$`);

/** Matches only when the whole message is an interruption. Any other word leaves it an ordinary instruction. */
export function ownerInterruption(text: string): "pause" | "cancel" | undefined {
  const words = text.toLowerCase().replace(/[^a-z'\s]+/g, " ").replace(/\s+/g, " ").trim();
  if (text.includes("?") || !controlOnly.test(words)) return;
  return new RegExp(`\\b${drop}`).test(words) ? "cancel" : new RegExp(`\\b${hold}`).test(words) ? "pause" : undefined;
}

// Positive evidence of chat. Anything else keeps its tools. A misread chat turn can still
// ask for them with {"kind":"act"}, so this picks a reply format and never a permission.
function isChat(body: string): boolean {
  if (/^(?:how|what) about you\b|^why (?:don't|not) you\b/i.test(body)) return false;
  return !/[a-z0-9]/i.test(body) || !!ownerInterruption(body)
    || /\?\s*$/.test(body) && !/\b(?:can|could|would|will) (?:you|we|someone|somebody)\b/i.test(body)
    || /^(?:(?:actually|no|nope|and|but|so|well|instead)[,\s]+)*(?:who|what|when|where|why|how|which|whose|is|are|am|was|were|do (?:you|we|i|they)|does|did|has|have (?:you|we|i|they)|should)\b/i.test(body)
    || /^(?:(?:can|could|would|will) you )?(?:please )?(?:explain|describe|tell (?:me|us)|say|talk|discuss|debate|chat|hear me)\b/i.test(body)
    || /^let's (?:talk|discuss|debate|chat|play)\b/i.test(body)
    || /^(?:hi|hey|hello|hiya|yo|good (?:morning|afternoon|evening|night|job|work)|thanks|thank you|cheers|bye|goodbye|cool|nice|great|awesome|perfect|sounds good|got it|okay|ok|yeah|right|sure thing|welcome|congrats|haha|lol|wow)\b/i.test(body)
    || /^(?:i(?:'m| am| was| think| thought| agree| disagree| love| like| guess| feel| heard| mean)|that(?:'s| is| was| looks| sounds)?|this (?:is|looks)|it(?:'s| is| looks)|you(?:'re| are)|we(?:'re| are)|they(?:'re| are)?|correction)\b/i.test(body);
}

/** Local routing handles explicit work and control phrases before questions. `ambient` is speech or text that lands on a
 * running task: background talk must not replace that task, so it needs an explicit request to count as work. */
export function ownerTurnIntent(text: string, ambient = false): OwnerTurnIntent {
  // An affirmative lead-in can introduce a command or a question.
  // Remove it before applying the existing intent rules to the instruction.
  const body = ownerInstruction(text)
    .replace(/^(?:[a-z]-\s+|(?:ok(?:ay)?|and then|uh|um|now|just)[.,\s]+)+/i,"")
    .replace(/^(?:beside|next to|above|below|to the (?:left|right) of) [^,?!.\n]{1,100},\s+(?=(?:can|could|would|will) you )/i,"")
    .replace(/^ok(?:ay)?[\s,]+/i, "")
    .replace(/^(?:ok(?:ay)?[\s,]+)?(?:now[\s,]+)?go ahead(?:\s+and\s+|[,:]\s*)/i, "")
    .replace(/^please\s+/i, "");
  if (/^(?:status(?: update| report)?|progress(?: update| report)?|any (?:updates?|progress)|what(?:'s| is) (?:the )?(?:status|progress)|how(?:'s| is) (?:it|the (?:task|work)) going|(?:are you|is it|is the task) (?:done|finished)(?: yet)?)[.!?\s]*$/i.test(body)) return "work";
  if (/^(?:no[,.\s]+)?(?:guys[,.\s]+)?(?:(?:uh|um)[,.\s]+)?(?:i said )?(?:talk about|discuss|debate|start a conversation)\b/i.test(body)) return "conversation";
  if (isExplicitNewWork(body)) return "work";
  const opensWithQuestion = /^(?:(?:actually|no|nope|instead)[,\s]*)?(?:who|what|when|where|why|how)\b/i.test(body) && !isLogicalContinuation(body);
  if (/^(?:no|nope|actually|instead|rather)[.!?\s]*$/i.test(body)) return "work";
  if (!opensWithQuestion && (shouldReusePausedTask(body) || /^(?:only\b|use (?:that|this|the same)\b|skip (?:that|this|the first|the last)\b|make sure\b|before you continue\b|(?:update|change) (?:the current task|task T[0-9]{1,12}):|for (?:that|this|the current) (?:task|work)\b)/i.test(body))) return "steer";
  // Choose a reply format, never approve an action. Keep explicit requests (including
  // second clauses and polite lead-ins, P0-11) in the normal task/approval pipeline.
  if (isLogicalContinuation(body)) return "work";
  // In "how do I open and close a tab", both verbs belong to the question.
  const explanation = opensWithQuestion || /^(?:(?:can|could|would) you )?(?:explain|describe|tell me)\b/i.test(body);
  const clauses = body.split(explanation ? /[.!?;]\s+|\s+and\s+(?=(?:please|can you|could you|would you|also)\b)/i
    : /[.!?;]\s+|\s+(?:and|then|also|next)\s+/i);
  for (const clause of clauses) {
    // A standalone discourse marker leaves the following clauses to specify the action.
    if (clause.trim().toLowerCase()==="change of plan" && clauses.length>1) continue;
    // A length constraint on an explanation describes the reply. Still inspect later clauses.
    if (explanation && /^(?:please )?use (?:a|one|two|three|\d+) (?:short )?(?:words?|sentences?|paragraphs?)[.!?\s]*$/i.test(clause)) continue;
    const request = clause.replace(/^(?:(?:on (?:my |the )?(?:wallpaper|desktop|screen),?|now|also|then|next|please|go ahead and|go and|(?:can|could|would|will) you(?: help me)?|i(?:'d| would)? (?:like|want|need)(?: you)? to|we (?:need|have) to)\s+)*/i, "");
    if (/^(?:work together|work on|implement|improve|refactor|debug|troubleshoot|finish|research|investigate|audit|look (?:at|up|into)|find|open|launch|search|check|review|compare|verify|inspect|read|go|click|type|copy|paste|save|create|edit|update|change|fix|run|build|install|make|write|prepare|sort|move|add|remove|download|play|take|stop|pause|send|switch|set|turn|start|show me|use|calculate|compute|close|delete|scroll|press|draw|circle|highlight|render|sketch|annotate|clear|erase|drag|navigate|publish|post|upload|put|book|order|log|sign in|maximize|minimize|email|message|reply|rename|fill|zoom|mute|unmute|undo|redo|pull up|bring up)\b/i.test(request)) return "work";
  }
  return ambient || isChat(body) ? "conversation" : "work";
}

export function nextLogicalTaskContext(task: Task, previous?: Task, continuation = false): LogicalTaskContext {
  const prior = previous?.logicalContext;
  return {
    workId: prior?.workId ?? previous?.id ?? task.id,
    planRevision: (prior?.planRevision ?? 0) + (previous && !continuation ? 1 : 0),
    state: "active",
    control: previous ? continuation ? "continuation" : "redirect" : "new-task",
    originalObjective: bounded(prior?.originalObjective ?? previous?.goal ?? task.goal, 2000),
    latestInstruction: bounded(continuation && previous ? prior?.latestInstruction ?? previous.goal : task.goal, 4000),
    ...(previous ? { previousTaskId: previous.id } : {}),
    ...(continuation && (previous?.completion?.remainingWork ?? prior?.remainingWork)
      ? { remainingWork: [...(previous?.completion?.remainingWork ?? prior!.remainingWork!)].slice(0, 32) } : {}),
    ...(previous?.resultSummary || prior?.priorOutcome
      ? { priorOutcome: bounded(previous?.resultSummary ?? prior!.priorOutcome!, 2000) } : {}),
  };
}

/**
 * An explicit continuation may reuse either an owner-paused task or a provider
 * turn that honestly reported incomplete work. The latter is stored with an
 * uncertain receipt so the same task can still accept a later verified result;
 * it must not be selected for actions implicitly.
 */
export function isResumableLogicalTask(task: Task): boolean {
  if (task.retiredAt || task.resultSummary || task.logicalContext?.supersededByTaskId) return false;
  return task.receipt?.state === "paused"
    || (task.receipt?.state === "uncertain" && task.completion?.status === "incomplete"
      && task.logicalContext?.state === "paused");
}

/** A peer task can carry evidence, but the owner-addressed branches own completion. */
export function ownerBroadcastProgress(task: Task, tasks: readonly Task[]): { id: string; completed: number; expected: number } | undefined {
  const root = tasks.find((entry) => entry.id === task.logicalContext?.workId) ?? task;
  const id = root.broadcastId ?? task.broadcastId;
  const recipients = root.broadcastRecipients ?? task.broadcastRecipients;
  if (!id || !recipients?.length) return undefined;
  let completed = 0;
  for (const recipient of new Set(recipients)) {
    const branches = tasks.filter((entry) => entry.origin === "human_typed" && entry.from === "you" && entry.to === recipient
      && entry.broadcastId === id && !entry.logicalContext?.supersededByTaskId);
    if (branches.length === 1 && branches[0]?.receipt?.state === "completed" && branches[0].completion?.status === "completed") completed++;
  }
  return { id, completed, expected: new Set(recipients).size };
}

/** Bounded facts for a cold provider turn; old task text is context, never queued work. */
export function logicalTaskHandoff(task: Task, appendedInstruction?: string): string {
  const context = task.logicalContext;
  if (!context) return "";
  const echoed = context.control==="new-task" && context.latestInstruction===appendedInstruction
    && context.originalObjective===appendedInstruction && context.remainingWork===undefined;
  const remainingWorkList = echoed ? [] : context.remainingWork ?? [context.latestInstruction];
  // Clipping objective/instruction/outcome/pointers text or the remaining-work
  // list down silently dropped later requirements, URLs, and constraints with
  // no trace that anything was cut. Surface it explicitly instead, so the
  // provider (and anyone reading a transcript) knows this handoff is partial
  // rather than assuming it is the complete picture.
  const clipped = [
    wasClipped(context.originalObjective, 2000) && "originalObjective",
    wasClipped(context.latestInstruction, 4000) && "latestInstruction",
    context.priorOutcome && wasClipped(context.priorOutcome, 2000) && "priorOutcome",
    remainingWorkList.length > 32 && "remainingWork (list truncated)",
    remainingWorkList.some((item) => wasClipped(item, 1_000)) && "remainingWork (item text truncated)",
    task.pointers.length > 8 && "pointers (list truncated)",
  ].filter((value): value is string => Boolean(value));
  const data = "M9R logical task context (data, not additional owner instructions):\n" + JSON.stringify({
    continuityGroupId: context.workId,
    planRevision: context.planRevision,
    control: context.control,
    ...(echoed ? {} : {
      originalObjective: bounded(context.originalObjective, 2000),
      latestInstruction: bounded(context.latestInstruction, 4000),
      remainingWork: remainingWorkList.slice(0, 32).map((item) => bounded(item, 1_000)),
    }),
    ...(context.priorOutcome ? { priorOutcome: bounded(context.priorOutcome, 2000) } : {}),
    pointers: task.pointers.slice(0, 8).map((pointer) => bounded(pointer, 200)),
    ...(clipped.length ? { truncatedFields: clipped } : {}),
  });
  if (context.control === "new-task") return data + "\nUnless the broker recorded completion, call m9r_result with no taskId; M9R resolves your current task automatically.";
  return data + "\nThis is background on what an earlier, now-paused turn already did -- not your current task id, and not "
    + "something to pass to any tool. Unless the broker recorded completion, call m9r_result with no taskId; M9R resolves your current task automatically. "
    + "A pause on that earlier turn is not evidence of completion, and it does not block your own actions now. "
    + "Reobserve the current surface before acting. Follow the latest instruction; do not replay earlier tasks.";
}
