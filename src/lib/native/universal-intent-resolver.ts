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

// A bare domain ("blinn.edu", "news.ycombinator.com") is just as much a browser/navigate
// signal as a scheme or a word like "site" -- most real navigation requests name only the
// domain. Requiring a real letter-led label before the dot keeps this from firing on plain
// sentences that merely contain a period (e.g. "Open it. Then click Save.").
const DOMAIN_LIKE = /\bhttps?:\/\/\S+|\bwww\.[a-z0-9-]+\.[a-z]{2,}\b|\b[a-z][a-z0-9-]{1,62}\.(?:com|org|net|edu|gov|io|co|app|dev|ai|us|uk|ca|info|biz)\b/i;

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
  const systemControl = /\bbrightness\b/.test(lower) ? "display_brightness"
    : /\b(?:microphone|mic)\b/.test(lower) ? "microphone"
      : /\b(?:media|play\s*pause|next\s+track|previous\s+track)\b/.test(lower) ? "media"
        : /\b(?:volume|audio|sound|speaker)\b/.test(lower) ? "output_audio" : undefined;
  if (!systemControl) return {};
  const systemAction = /\b(?:increase|raise|turn\s+up|louder|up)\b/.test(lower) ? "increase"
    : /\b(?:decrease|lower|turn\s+down|quieter|down)\b/.test(lower) ? "decrease"
      : /\b(?:mute|silence)\b/.test(lower) ? "mute"
        : /\bunmute\b/.test(lower) ? "unmute"
          : /\b(?:set|change)\b/.test(lower) ? "set"
            : /\b(?:play|pause|play\s*pause)\b/.test(lower) ? "play_pause"
              : /\bnext\b/.test(lower) ? "next" : /\b(?:previous|back)\b/.test(lower) ? "previous" : "get";
  return { systemControl, systemAction };
}

function inferMode(text: string, navigationCommit: boolean): UniversalIntentContract["constraints"] & { mode: IntentMode } {
  const lower = text.toLowerCase();
  // Allow natural conjunctions such as "do not submit or advance" without
  // treating the second verb as a positive instruction. The bounded window
  // prevents a distant sentence from changing the current intent.
  const noAdvance = /\b(?:do\s+not|don't|dont|never|without)\b[^.!?]{0,48}\b(?:advance|continue|go\s+to\s+the\s+next|next\s+(?:question|item|page))\b/.test(lower);
  const noSubmit = /\b(?:do\s+not|don't|dont|never|without)\b[^.!?]{0,48}\b(?:submit|send|post|finish|publish)\b/.test(lower);
  const submit = /\b(?:submit|send|post|publish|finish(?:\s+and\s+submit)?)\b/.test(lower) && !noSubmit;
  const advance = /\b(?:advance|continue|next\s+(?:question|item|page)|go\s+to\s+the\s+next)\b/.test(lower) && !noAdvance;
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
    ...(firstMatch(normalizedText, [/\b(?:open|launch|start)\s+(.+?)(?:\s+(?:app|application|program))?(?:\s+and\b|\s+then\b|$)/i]) && surface === "app" ? { app: firstMatch(normalizedText, [/\b(?:open|launch|start)\s+(.+?)(?:\s+(?:app|application|program))?(?:\s+and\b|\s+then\b|$)/i]) } : {}),
    ...(firstMatch(normalizedText, [/\b(?:search|look\s+up|find)\s+(?:for\s+)?["“]?(.+?)["”]?(?:\s+on\s+|\s+in\s+|$)/i]) ? { query: firstMatch(normalizedText, [/\b(?:search|look\s+up|find)\s+(?:for\s+)?["“]?(.+?)["”]?(?:\s+on\s+|\s+in\s+|$)/i]) } : {}),
    ...(hint?.controls?.find((control) => control.enabled !== false && control.label && normalizedText.toLowerCase().includes(control.label.toLowerCase()))?.label ? { control: hint.controls.find((control) => control.enabled !== false && control.label && normalizedText.toLowerCase().includes(control.label.toLowerCase()))?.label } : {}),
    ...(/\b(?:dictation|voice\s+typing)\b/i.test(normalizedText) ? { control: "dictation" } : {}),
  };
  const navigationCommit = /\b(?:go\s+to|navigate\s+to|visit)\b/i.test(normalizedText)
    && (DOMAIN_LIKE.test(normalizedText) || /\b(?:https?:\/\/|www\.|site|website|page)\b/i.test(normalizedText));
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
