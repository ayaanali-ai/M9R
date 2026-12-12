/**
 * Small, provider-neutral intent contract for desktop work.
 *
 * This is a safety-contract helper, not a route planner. The provider chooses
 * which computer-use channel to call from the task and current evidence. This
 * module only records deterministic commit/advance boundaries and echoes an
 * explicitly observed target hint.
 */
export type IntentSurface = "browser" | "app" | "desktop" | "system" | "unknown";
export type IntentAction = "observe" | "open_app" | "navigate" | "click" | "type" | "select" | "scroll" | "drag" | "system_control" | "answer_in_place" | "focus" | "window_control" | "browser_tab" | "file" | "menu" | "search" | "unknown";
export type IntentMode = "explain" | "prepare" | "advance" | "submit";

export interface IntentObservationHint {
  targetKind?: "desktop" | "app-window" | "browser-tab";
  title?: string;
  url?: string;
  controls?: readonly { label?: string; role?: string; enabled?: boolean; actions?: readonly string[] }[];
}

export interface UniversalIntentStep {
  kind: "bind-foreground" | "browser-tab-select" | "observe-structure" | "observe-visual" | "launch-search" | "semantic-target" | "coordinate-fallback" | "reobserve" | "verify" | "ask";
  reason: string;
}

export interface UniversalIntentContract {
  version: "m9r.intent.v1";
  rawText: string;
  normalizedText: string;
  surface: IntentSurface;
  action: IntentAction;
  mode: IntentMode;
  constraints: { allowAdvance: boolean; allowSubmit: boolean; allowNavigationCommit: boolean };
  confidence: number;
  ambiguity: readonly string[];
  entities: {
    app?: string; query?: string; field?: string; value?: string; control?: string;
    systemControl?: "display_brightness" | "output_audio" | "media" | "microphone";
    systemAction?: "get" | "set" | "increase" | "decrease" | "mute" | "unmute" | "play_pause" | "next" | "previous";
    windowOperation?: "minimize" | "maximize" | "restore" | "resize" | "move" | "close";
  };
  preferredObservation: "desktop" | "app-window" | "browser-tab";
  plan: readonly UniversalIntentStep[];
  fallbackPolicy: {
    structureFirst: true;
    screenshotFallback: true;
    currentForegroundFirst: true;
    startSearchBeforeTaskbar: true;
    boundedReobserveAfterMutation: true;
    noImplicitForegroundTakeover: true;
  };
}

// A bare domain ("blinn.edu", "news.ycombinator.com", "x.com") is just as much a
// browser/navigate signal as a scheme or a word like "site" -- most real navigation
// requests name only the domain. Requiring a real letter-led label before the dot keeps
// this from firing on plain sentences that merely contain a period (e.g. "Open it. Then
// click Save."). The TLD suffix is matched generically (2-24 letters) rather than against
// a fixed allowlist, and the label itself may be a single character ("x.com"), since a
// finite TLD list and a 2-char-minimum label both silently missed real domains and caused
// "Open example.com" / "Go to x.com" to be misrouted as a non-navigation submission.
const DOMAIN_LIKE = /\bhttps?:\/\/\S+|\bwww\.[a-z0-9-]+\.[a-z]{2,}\b|\b[a-z][a-z0-9-]{0,62}\.[a-z]{2,24}\b/i;
// localhost / bare-IP + optional port is a navigation target even though it has no TLD.
const LOCAL_HOST_LIKE = /\blocalhost(?::\d{1,5})?\b|\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/i;

function clean(value: string): string { return value.trim().replace(/\s+/g, " ").slice(0, 4_000); }
function firstMatch(value: string, patterns: readonly RegExp[]): string | undefined {
  for (const pattern of patterns) { const match = value.match(pattern); if (match?.[1]) return clean(match[1]); }
  return undefined;
}

function inferSurface(_text: string, hint?: IntentObservationHint): IntentSurface {
  if (hint?.targetKind === "browser-tab") return "browser";
  if (hint?.targetKind === "app-window") return "app";
  if (hint?.targetKind === "desktop") return "desktop";
  return "unknown";
}

function inferSystem(text: string): UniversalIntentContract["entities"] {
  const lower = text.toLowerCase();
  // Bare "media" matched "social media", "my media library", etc. and claimed the whole
  // sentence as a media-player control. Require it to actually name a media-control verb
  // or noun phrase ("play media", "pause media", "next/previous track", "media player"/
  // "media controls") instead of the bare word.
  const systemControl = /\bbrightness\b/.test(lower) ? "display_brightness"
    : /\b(?:microphone|mic)\b/.test(lower) ? "microphone"
      : /\b(?:play|pause)\s*(?:\/|or)?\s*(?:play)?\s*pause\b|\bnext\s+track\b|\bprevious\s+track\b|\bmedia\s+(?:player|controls?)\b|\bplay\s+media\b|\bpause\s+media\b/.test(lower) ? "media"
        : /\b(?:volume|audio|sound|speaker)\b/.test(lower) ? "output_audio" : undefined;
  if (!systemControl) return {};
  // Check explicit mute/unmute/set verbs before the vaguer increase/decrease words --
  // "Scroll up and mute speaker" otherwise matched the bare "up" in "Scroll up" and
  // reported systemAction "increase" even though "mute" is the actual instruction. Bare
  // "up"/"down" are dropped entirely in favor of phrases that actually mean volume/
  // brightness movement ("turn up/down", "louder", "quieter", "raise", "lower").
  const systemAction = /\b(?:mute|silence)\b/.test(lower) ? "mute"
    : /\bunmute\b/.test(lower) ? "unmute"
      : /\b(?:increase|raise|louder)\b|\bturn\s+(?:\w+\s+){0,3}up\b|\b(?:volume|brightness|audio|sound)\s+up\b/.test(lower) ? "increase"
        : /\b(?:decrease|lower|quieter)\b|\bturn\s+(?:\w+\s+){0,3}down\b|\b(?:volume|brightness|audio|sound)\s+down\b/.test(lower) ? "decrease"
          : /\b(?:set|change)\b/.test(lower) ? "set"
            : /\b(?:play|pause)\b/.test(lower) ? "play_pause"
              : /\bnext\b/.test(lower) ? "next" : /\b(?:previous|back)\b/.test(lower) ? "previous" : "get";
  return { systemControl, systemAction };
}

function inferMode(text: string, navigationCommit: boolean): UniversalIntentContract["constraints"] & { mode: IntentMode } {
  const lower = text.toLowerCase();
  // Allow natural conjunctions such as "do not submit or advance" without
  // treating the second verb as a positive instruction. The bounded window
  // prevents a distant sentence from changing the current intent.
  // The negation window used to be bounded to 48 chars of the SAME sentence, which still
  // let an arbitrarily early negation in a long clause fall outside the window and get
  // ignored, and let a generic word like "post"/"finish" appearing in an unrelated later
  // clause flip allowSubmit globally. Scope negation to the current sentence only (split on
  // ./!/?), with no further distance limit inside it, and require submit/send/post/finish/
  // publish to themselves be the clause actually containing (or immediately following) the
  // negation -- not merely co-occurring anywhere in the whole text.
  const clauses = lower.split(/[.!?]+/);
  const NEGATION = /\b(?:do\s+not|don't|dont|never|without)\b/;
  const NO_ADVANCE_VERB = /\b(?:advance|continue|go\s+to\s+the\s+next|next\s+(?:question|item|page))\b/;
  // Bare "finish" ("I need to finish reading this") is not itself a submit signal -- it
  // used to fire globally from any clause in the text, even one unrelated to the actual
  // control being acted on. Only "finish and submit" (an explicit compound instruction)
  // counts; "submit"/"send"/"post"/"publish" alone remain valid triggers.
  const SUBMIT_VERB = /\b(?:submit|send|post|publish|finish\s+and\s+submit)\b/;
  let submit = false;
  let advance = false;
  for (const clause of clauses) {
    const negated = NEGATION.test(clause);
    if (SUBMIT_VERB.test(clause) && !negated) submit = true;
    if (NO_ADVANCE_VERB.test(clause) && !negated) advance = true;
  }
  const explain = /\b(?:explain|what(?:'s|\s+is)|why|how\s+does|tell\s+me|answer\s+in\s+(?:chat|m9r)|look\s+at|inspect|show\s+me|see\s+what)\b/.test(lower);
  const prepare = /\b(?:prepare|draft|fill|type|write|complete)\b/.test(lower);
  const mode: IntentMode = submit ? "submit" : advance ? "advance" : explain && !prepare ? "explain" : "prepare";
  // Committing a URL-bar navigation with Enter is not a data submission -- it is the
  // normal way a "navigate" action finishes, on every provider and every surface.
  // The no-submit gate in computer-use-mcp.ts otherwise blocks that Enter keystroke
  // for any task whose text never happened to contain a word like "submit"/"send",
  // which is every plain "go to <url>" request. This exception used to widen the
  // single shared allowSubmit flag, which also bypassed the separate check for
  // clicking an actual control labelled submit/send/post/publish/finish/done --
  // a "go to example.com" task could then click a real Send button later in the
  // same task with the no-submit gate never catching it. Keep it as its own,
  // narrower flag so only the Enter/URL-bar-commit checks see it.
  const allowNavigationCommit = navigationCommit;
  return { mode, allowAdvance: advance || submit, allowSubmit: submit, allowNavigationCommit };
}

export function resolveUniversalIntent(rawText: string, hint?: IntentObservationHint): UniversalIntentContract {
  if (typeof rawText !== "string" || clean(rawText).length === 0) throw new Error("Intent text must contain at least one non-space character.");
  const normalizedText = clean(rawText);
  const surface = inferSurface(normalizedText, hint);
  const entities = { ...inferSystem(normalizedText),
    ...((normalizedText.match(/\b(minimize|maximize|restore|resize|move|close)\b/i)?.[1])
      ? { windowOperation: normalizedText.match(/\b(minimize|maximize|restore|resize|move|close)\b/i)![1].toLowerCase() as "minimize" | "maximize" | "restore" | "resize" | "move" | "close" } : {}),
    // Launching an app from the desktop (no existing app-window/browser-tab target yet,
    // so `surface` is "desktop" or "unknown", not "app") still names the app to open --
    // restricting this to surface === "app" meant `entities.app` was always undefined for
    // the single most common case, a cold launch from the desktop.
    ...(firstMatch(normalizedText, [/\b(?:open|launch|start)\s+(.+?)(?:\s+(?:app|application|program))?(?:\s+and\b|\s+then\b|$)/i]) ? { app: firstMatch(normalizedText, [/\b(?:open|launch|start)\s+(.+?)(?:\s+(?:app|application|program))?(?:\s+and\b|\s+then\b|$)/i]) } : {}),
    ...(firstMatch(normalizedText, [/\b(?:search|look\s+up|find)\s+(?:for\s+)?["“]?(.+?)["”]?(?:\s+on\s+|\s+in\s+|$)/i]) ? { query: firstMatch(normalizedText, [/\b(?:search|look\s+up|find)\s+(?:for\s+)?["“]?(.+?)["”]?(?:\s+on\s+|\s+in\s+|$)/i]) } : {}),
    // A 1-character (or otherwise too-short) UIA label matched via raw `.includes()`
    // anywhere in the sentence -- e.g. a control labeled "X" matched the "x" in almost
    // any word. Require a real word-boundary match, and require the label to be long
    // enough to be a meaningful match (2+ characters).
    ...(hint?.controls?.find((control) => control.enabled !== false && control.label && control.label.trim().length >= 2
      && new RegExp(`\\b${control.label.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(normalizedText))?.label
      ? { control: hint.controls.find((control) => control.enabled !== false && control.label && control.label.trim().length >= 2
        && new RegExp(`\\b${control.label.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(normalizedText))?.label } : {}),
    ...(/\b(?:dictation|voice\s+typing)\b/i.test(normalizedText) ? { control: "dictation" } : {}),
  };
  // "Open example.com" is as much a navigation commit as "Go to example.com" -- require
  // either an explicit navigation verb (go to/navigate to/visit/open) OR a bare domain-like
  // token on its own (someone just pasting a URL). localhost/IP:port targets have no TLD at
  // all and are matched separately.
  // A web address is not an application name ("Open example.com" must not try to launch an app called example.com).
  if (entities.app && (DOMAIN_LIKE.test(entities.app) || LOCAL_HOST_LIKE.test(entities.app) || /^https?:\/\//i.test(entities.app))) delete entities.app;
  const navigationVerbPresent = /\b(?:go\s+to|navigate\s+to|visit|open)\b/i.test(normalizedText);
  const navigationTargetPresent = DOMAIN_LIKE.test(normalizedText) || LOCAL_HOST_LIKE.test(normalizedText)
    || /\b(?:https?:\/\/|www\.|site|website|page)\b/i.test(normalizedText);
  const navigationCommit = navigationTargetPresent && (navigationVerbPresent || /^https?:\/\//i.test(normalizedText.trim()));
  const action: IntentAction = "unknown";
  const mode = inferMode(normalizedText, navigationCommit);
  const ambiguity: string[] = [];
  if (surface === "unknown") ambiguity.push("No observed target hint was supplied; the model selects the channel from the request and current evidence.");
  const preferredObservation = hint?.targetKind ?? "desktop";
  return {
    version: "m9r.intent.v1", rawText, normalizedText, surface, action, mode: mode.mode,
    constraints: { allowAdvance: mode.allowAdvance, allowSubmit: mode.allowSubmit, allowNavigationCommit: mode.allowNavigationCommit },
    confidence: surface === "unknown" ? 0.5 : 1,
    ambiguity, entities, preferredObservation, plan: [],
    fallbackPolicy: { structureFirst: true, screenshotFallback: true, currentForegroundFirst: true, startSearchBeforeTaskbar: true, boundedReobserveAfterMutation: true, noImplicitForegroundTakeover: true },
  };
}
