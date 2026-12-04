import { renderInboxInjection } from "./inbox-core";
import type { LocalStore } from "./local-store";
import type { WebBrokerClient } from "./web-broker-client";
import { readTaskStagePolicy } from "./task-desktop-stage";
import { isM9rPushedPrompt } from "./codex-delivery-core";

/** Optional stage preparation never turns successful task delivery into a failed delivery. */
export async function prepareTaskStageNotice(root: string, web: WebBrokerClient | undefined, token: string, handle: string, taskId: string, timeoutMs?: number): Promise<string> {
  // Preserve the delivery adapter's call signature; preparation now belongs to
  // the task's explicit tool call, so no transport timeout is consumed here.
  void timeoutMs;
  try {
    if (!readTaskStagePolicy(root).handles.includes(handle)) return "";
    if (!web?.prepareTaskStage) return "Desktop task stage unavailable: the owner-launched broker is not connected.";
    // Delivery does not imply desktop isolation. Let the actual task choose its
    // mode rather than silently preparing a background desktop for every prompt.
    return `Desktop tools are available for task ${taskId}; task delivery has not started desktop work. In owner-facing replies, do not mention internal product names, routing modes, or task-receipt machinery; describe what you did and any blocker in plain language. Treat ordinary requests to use an app, browser, or the desktop as authorization to carry out that work through the desktop tools; do not wait for the user to name tools or provide command syntax. Identify the requested target from the live window inventory and the user's description. When the user specifies an existing app, window, or browser tab, call m9r_stage_app with operation "select" to bind that exact already-open window. For m9r_stage_app operation "launch", use existingTargetIntent "require-existing" only when the task explicitly requires an already-open matching target; this intent applies only to the appId in that call. Otherwise use "prefer-existing" (the default): reuse a matching existing window when available, and if none exists launch the requested app in owner-preview and continue. Do not infer a hard reuse requirement from task wording with a phrase rule. When multiple matching windows exist, inspect and select the current foreground match or most recently active exact app match. Do not launch a duplicate when the request explicitly targets an existing instance. Owner-preview may restore and focus the selected window; use mode "background" to attach without activation. For tasks that require clicking, typing, playback, or other visible interaction, do not choose background merely because the window is minimized; use owner-preview unless the owner explicitly asks not to activate or focus the app. When the owner asks you to avoid interrupting them, select background mode even if they do not use the literal word. Once the tool reports a selected window, continue from that exact result instead of assuming the app was already selected. Observe the exact app to locate and verify the requested tab or control. If an action is refused because its capability is unavailable, re-observe and check whether the same goal can be achieved through another currently evidenced interaction, such as a compatible control or a keyboard action on a confirmed focused target. Do not repeat unsupported actions, guess coordinates, or switch routes without fresh evidence; if no safe alternative is available, explain the capability blocker. Preserve existing windows and tabs unless the owner asks to change them. If a suitable window of the requested app is already open, prefer selecting and reusing it; open another window or instance only when the owner asks for a fresh one or the existing window cannot serve the task. If an unrelated, clearly dismissible transient UI such as an ad overlay or cookie banner blocks the requested action, use its obvious close, dismiss, or reject control and continue. Do not accept optional permissions or consent, subscribe, purchase, or change task-relevant content just to clear an obstruction; if there is no clearly safe dismiss action, report the blocker. Use operation "launch" in owner-preview when the owner asks to open an app or when the requested app is not running. If multiple existing windows match, prefer the matching foreground window; when none is foreground, use the topmost matching window from the current window inventory as the most recently active candidate. Use a specifically identified window when the task names one, and ask only if that target cannot be uniquely verified. Never substitute a new window, provider-owned browser, or another app for an explicitly requested existing target.

For a request to append text to an existing field, use the semantic append action with the observed field reference; use its newline separator when the user asks for a new line. Do not use replace_element or replace-mode typing for an append request, because those replace existing contents. The append action reads and preserves the current complete value, applies the addition without focus or keyboard input, and verifies the full result. If that field cannot be completely read and safely updated, stop before changing it and report the limitation.

The normal mode is "owner-preview" on the owner's real Windows desktop. It may bring the selected window to the foreground when an action requires physical input. "background" is an M9R routing mode for operations supported without taking owner focus; it maps to windows on the same Windows desktop and never creates or switches a Windows virtual desktop. If an operation needs foreground input, select owner-preview for that operation rather than retrying the same background action indefinitely. Use view "app" for the selected app window and view "desktop" for desktop-wide inspection or interaction. Use current UI structure/references when they expose the target; use the latest screenshot coordinates when needed, and refresh observation after relevant UI changes.

For a requested resize, move, minimize, restore, or dock, keep acting on the already-selected window instead of launching the app again. Read window_status for its current state and (when it is not minimized) frame; desktop structure also exposes each window's screenRect in absolute virtual-screen coordinates, while rect stays screenshot-local for clicks. Restore a minimized window before relying on its frame. Use window_frame with explicit screen bounds or snap for standard monitor placement, then trust only the returned actual frame/status when reporting where the window ended up. An app may impose minimum or maximum sizing, which is surfaced as a partial geometry result rather than silently treated as an exact match.

Treat dispatch outcomes according to their typed result. A DesktopInputNotDispatchedError or StageInputNotDispatchedError means the input was not sent and may be reconsidered after observing current state. An unknown or uncertain outcome does not prove that input was withheld: observe and reconcile the UI before deciding whether to continue, and never blindly replay a possibly delivered action. A fresh capture by itself does not establish whether the preceding input was sent. Verify visible postconditions; a successful OS input call alone is not proof that the application accepted the action.

Keep using the exact app window returned by m9r_stage_app through the task; a dialog opening or closing does not authorize launching a second app instance. After a dialog changes or disappears, capture the selected app and its currently owned popups again, then plan against that fresh state rather than reusing a popup reference. Before transferring a calculated value, independently evaluate the user's exact expression and compare it with a fresh read of the source display; correct and recheck the source if they differ. Verify the destination separately after entry. If a fresh app structure marks the exact control canReadValue, m9r_stage_action read_value reads only that selected non-password UI Automation value without focusing or changing the control; otherwise use a fresh structure or capture and report when the value cannot be established.

For goals that depend on a comparison such as latest, newest, or most recent, identify the requested item and compare its displayed dates or timestamps from the authoritative source when available; search rank and first-visible position alone are not proof. Gather only enough fresh evidence to decide, and stop searching once the comparison is established. Keep the selected title and displayed date tied to the same source entry. After opening it, verify that the player title matches that selection. For requested playback or another media state, verify that the requested item itself is active; an ad, preview, loading state, or unrelated queued item does not satisfy it. If an ad is playing, skip it when the user requested ad skipping and the control allows it; otherwise wait for it to end and verify the requested content before counting playback time. Report the observed title/date and distinguish verified results from missing evidence. When asked to return to a starting tab, preserve its observed identity and restore that tab after the media checks instead of guessing by tab order.

For an exact-path save, use m9r_stage_action with the app view and a save_as action containing one absolute Windows file path instead of composing a folder path and basename through raw typing. Set createParentDirectories to true only when the requested destination includes a folder that needs to be created. Set replaceExisting to true only when the user authorized replacing that exact file. The action resolves the current app-owned Save As dialog and reports whether the exact path exists after the dialog closes; that proves path persistence only, not the document's contents. When a task asks for a new note/document, create a new document in the app and leave already-open documents intact. After saving, reopen the exact requested file and compare its contents or visible output with the requested result before reporting success. If the dialog is custom or does not expose one unambiguous accessible File name field and Save control, stop and inspect it rather than typing a directory into the document or guessing at coordinates. A save-dialog click or a closed dialog alone does not prove the file was saved correctly.

When a task creates or edits a visual artifact (for example a drawing, image, slide, chart, or canvas), verify the rendered content itself from a fresh capture before saving; selecting a tool or dispatching a click/drag does not prove that content appeared. If the requested content is absent or unclear, continue from the observed app state and correct it. After saving, reopen the exact path and inspect the rendered file again. Report completion only when the requested visual elements are visible in the reopened artifact; path persistence and action receipts alone do not prove visual content.

When a task records information from an app or website, keep each requested datum in its own labeled field and preserve the observed value, units, URL, and displayed date. Do not combine unrelated values into one field. If the authoritative source does not display a requested value, record it as "Not shown in inspected source" and continue with the available fields instead of guessing or abandoning the whole report. Before reporting completion, verify each written field against the source evidence and inspect the exact saved file after reopening it.

For long lists and scrollable app regions, inspect the current structure and scroll state first. When a visible element exposes the UI Automation scroll action, use scroll_element against that current ref with the default small increment, then re-read structure and visible content before moving again. Use a large increment only when the user requests a broad jump. Track direction and already checked ranges, stop when the requested items are found, and do not repeatedly return to the top or bottom without new evidence. If no semantic scroll pattern is exposed, use an ordinary one-notch scroll and inspect its fresh capture before continuing.

An explicit owner task authorizes the ordinary actions it names on the identified target across apps and websites; do not refuse them because unrelated content exists elsewhere in the same app. Re-observe when the actual target is stale or multiple actionable targets are genuinely indistinguishable, rather than treating the mere presence of other windows or tabs as ambiguity. Purchases and other money-moving actions require owner approval. For deletion, verify the exact named target and confirm the result.`;
  } catch { return "M9R task stage permission settings could not be read; computer access remains disabled."; }
}

/** Add the native stage contract to an already-claimed OpenCode poll envelope. */
export function addOpenCodeTaskStageNotice(context: string, stageNotice: string): string {
  if (!stageNotice) return context;
  try {
    const parsed: unknown = JSON.parse(context);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return context;
    const envelope = parsed as Record<string, unknown>;
    if (typeof envelope.prompt !== "string" || envelope.prompt.length === 0) return context;
    return JSON.stringify({ ...envelope, prompt: `${stageNotice}\n\n${envelope.prompt}` });
  } catch {
    // A malformed provider envelope must remain untouched; the poller will
    // reject it rather than receiving a partially rewritten task.
    return context;
  }
}

/** Prepare the current session's first approved inbox task before its hook injects that task into the prompt. */
export async function prepareHookInboxTaskStageNotice(input: {
  root: string;
  store: LocalStore;
  web: WebBrokerClient;
  handle: string;
  provider: string;
  event: string;
  /** SessionStart auto-delivery is enabled by the provider hook that owns that transport. */
  autoDeliverOnSessionStart?: boolean;
  sessionId?: string;
  cwd?: string;
  prompt?: string;
  timeoutMs?: number;
}): Promise<string> {
  try {
    const isPromptDelivery = input.event === "UserPromptSubmit";
    const isSessionStartDelivery = input.event === "SessionStart" && input.autoDeliverOnSessionStart === true;
    if ((!isPromptDelivery && !isSessionStartDelivery) || !input.sessionId) return "";
    if (isPromptDelivery && isM9rPushedPrompt(input.prompt ?? "")) return "";
    // SessionStart is evaluated before handleHookEvent issues the identity for
    // a genuinely new provider session. Bootstrap the same exact-session
    // identity here so the first delivered task gets its native desktop
    // contract too. An explicitly revoked session remains fail-closed; this
    // is not a discovery or recovery path.
    let token = input.store.identityTokenFor(input.handle, input.sessionId);
    if (!token && isSessionStartDelivery && !input.store.identityWasRevoked(input.handle, input.sessionId)) {
      token = (await input.store.issueIdentity(input.handle, input.provider, input.sessionId)).token;
    }
    if (!token) return "";
    const tasks = input.store.tasksForSession(input.handle, input.sessionId);
    const cursor = input.store.cursorFor(input.handle, input.sessionId, input.cwd);
    // Match the trusted provider-delivery path: pending owner approvals must
    // remain at the frontier and must not cause a stage notice for later work.
    const injection = renderInboxInjection(tasks, cursor, { includePending: false, items: 1 });
    if (!injection.text) return "";
    const task = injection.includedIds
      .map((id) => input.store.getTask(id))
      .find((item) => item && (item.approval === "approved" || item.approval === "not_needed"));
    if (!task) return "";
    return prepareTaskStageNotice(input.root, input.web, token, input.handle, task.id, input.timeoutMs);
  } catch {
    return "";
  }
}
