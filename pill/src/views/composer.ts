import {callControls} from "./call-controls";
import {calling,preemptTyped} from "../core/live-call";
// Message view: one line, your connected providers' logos inside it. Tap logos to choose who gets the message; with none
// chosen it goes to whoever is centred on the drum. Replies from agents appear above.

import { h, svg, clear } from "./dom";
import { ICONS } from "./icons";
import { Sound } from "../core/sound";
import { createDictation, type Dictation } from "../core/speech";
import { State, PROVIDER_COLORS, type AgentTask, type ApprovalInfo, type ChatMessage, type DroppedFile, type LinkOffer } from "../core/state";
import type { SessionRow } from "../core/transport";
import type { ViewActions, ViewHost } from "./views";
import { providerLogo } from "./provider";
import { typingDots } from "./typing-dots";
import { displayName, approvalSentence, plainStep } from "../core/humanize";
import { botGlowColor } from "../core/layout";
import { buildModelChip } from "./model-chip";

let nextId = 1;

/** Temporary diagnostic bridge for the dictation investigation; logs to the Rust process's stderr
 * when M9R_DEBUG=1, since this webview's own DevTools console has been unreliable to read live. */
function debugLog(msg: string): void {
  const invoke = (globalThis as { __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI_INTERNALS__?.invoke;
  if (invoke) void invoke("log_debug", { msg }).catch(() => {});
}

const hhmm = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

/** "Link a session…" under an undelivered message: pick which of the target agent's sessions this one should always reach. */
function linkPicker(offer: LinkOffer, linking: NonNullable<ViewActions["linking"]>, onHeightChange: () => void): HTMLElement {
  const toggle = h("button", { class: "chip settled", type: "button", text: "Link a session…" });
  const list = h("div", { class: "picker" });
  list.hidden = true;
  const wrap = h("div", { class: "link-offer" }, toggle, list);
  toggle.addEventListener("click", async () => {
    if (!list.hidden) { list.hidden = true; onHeightChange(); return; }
    clear(list);
    list.append(h("div", { class: "reply", text: "Loading…" }));
    list.hidden = false;
    onHeightChange();
    let rows: SessionRow[] = [];
    try { rows = await linking.list(offer.to); } catch { /* shown as "none seen" below */ }
    clear(list);
    if (rows.length === 0) list.append(h("div", { class: "reply", text: `No @${offer.to} sessions seen yet.` }));
    for (const row of rows.slice(0, 6)) {
      const item = h("button", { class: "chip settled picker-item", type: "button", text: `${row.cwd ?? "(no folder)"} · ${hhmm(row.lastSeenAt)}` });
      item.addEventListener("click", async () => {
        clear(wrap);
        try {
          await linking.link(offer, row.sessionId);
          wrap.append(h("div", { class: "reply", text: `Linked. Send it again and it will go to that @${offer.to} session.` }));
        } catch (err) {
          wrap.append(h("div", { class: "reply", text: `Couldn't link: ${String(err instanceof Error ? err.message : err).slice(0, 100)}` }));
        }
        onHeightChange();
      });
      list.append(item);
    }
    onHeightChange();
  });
  return wrap;
}

/** A sent message exactly as the owner typed it, plus who its leading "@codex @claude" names, for the logos beside it. */
export function sentMessage(text: string): { to: AgentTask[]; body: string } {
  const lead = /^(?:@[A-Za-z0-9-]+\s+)+/.exec(text)?.[0] ?? "";
  const to = [...lead.matchAll(/@([A-Za-z0-9-]+)/g)]
    .map((m) => State.tasks.find((t) => t.name.toLowerCase() === m[1].toLowerCase()))
    .filter((t): t is AgentTask => !!t);
  return { to, body: text };
}

/** React / Reply / More -- Muse's own hover row, vertically centred beside the bubble: to its left
 * for the owner's own (right-aligned) bubble, to its right for an agent's (left-aligned) one. The
 * owner's own bubble gets no Reply (there's no one to @-address), just React and More. */
function msgActions(message: ChatMessage, side: "left" | "right", startReply: (() => void) | null, undo?: HTMLElement): HTMLElement {
  const react = h("button", { class: "msg-act", type: "button", title: "React" }, svg(ICONS.heart, 13));
  react.classList.toggle("on", !!message.reaction);
  react.addEventListener("click", () => {
    State.setReaction(message.id, "❤️");
    react.classList.toggle("on", message.reaction === "❤️");
  });
  const reply = startReply
    ? h("button", { class: "msg-act", type: "button", title: "Reply" }, svg(ICONS.reply, 13))
    : null;
  reply?.addEventListener("click", startReply!);
  const menu = h("div", { class: "msg-more-menu" });
  menu.hidden = true;
  const copy = h("button", { class: "msg-more-item", type: "button", text: "Copy text" });
  copy.addEventListener("click", () => {
    void navigator.clipboard?.writeText(message.content).catch(() => {});
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
  });
  menu.append(copy);
  if (undo) menu.append(undo);
  const more = h("button", { class: "msg-act", type: "button", title: "More" }, svg(ICONS.ellipsis, 13));
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    more.setAttribute("aria-expanded", String(!menu.hidden));
    if (menu.hidden) return;
    const feed = menu.closest(".chat-log")?.getBoundingClientRect();
    if (feed) {
      menu.style.translate = "";
      const box = menu.getBoundingClientRect();
      const dx = Math.max(feed.left - box.left, Math.min(0, feed.right - box.right - 5));
      const dy = box.bottom > feed.bottom ? Math.max(feed.top - box.top, -box.height - 36) : 0;
      menu.style.translate = dx + "px " + dy + "px";
    }
    const close = (event: PointerEvent) => {
      if (!menu.hidden && menu.contains(event.target as Node)) return;
      document.removeEventListener("pointerdown", close);
      if (!more.contains(event.target as Node)) {
        menu.hidden = true;
        more.setAttribute("aria-expanded", "false");
      }
    };
    document.addEventListener("pointerdown", close);
  });
  return h("div", { class: `msg-actions on-${side}` }, react, reply, more, menu);
}

function bubble(message: ChatMessage, actions: ViewActions, onHeightChange: () => void, startReply: (to: string) => void,
  undoFor: (taskId: string) => HTMLElement | null): HTMLElement {
  if (message.role === "user") {
    const { to, body } = sentMessage(message.content);
    const who = to.length
      ? h("span", { class: "sent-to", title: `To ${to.map(displayName).join(", ")}` }, ...to.map((t) => providerLogo(t.provider, 11)))
      : null;
    // Attached paths travel in the text for the agent; the owner sees file chips, not a list of paths.
    const cut = body.indexOf(ATTACHED);
    const said = cut < 0 ? body : body.slice(0, cut);
    const files = cut < 0 ? [] : body.slice(cut + ATTACHED.length).split("\n").filter(Boolean);
    const bubbleEl = h("div", { class: "bubble", text: said });
    bubbleEl.append(msgActions(message, "left", null));
    if (files.length) {
      bubbleEl.append(h("span", { class: "bubble-files" }, ...files.map((f) => h("span", { class: "file-chip sent", title: f },
        svg(ICONS.doc, 11), h("span", { text: f.split(/[\\/]/).pop() ?? f })))));
    }
    // Only the failure case is worth surfacing here; a normal send needs no receipt bubble,
    // and the agent's reply (or an explicit failure report) is the real confirmation.
    const status = message.delivery === "unconfirmed"
      ? h("span", { class: "message-delivery", role: "status", text: "Send unconfirmed" })
      : null;
    return h("div", { class: "chat-row user" }, who, h("div", { class: "sent-message" }, bubbleEl, status));
  }
  // Replies arrive as "codex: text"; the handle becomes the provider's logo, never raw text in the bubble.
  const from = /^([A-Za-z0-9-]+):\s/.exec(message.content);
  const sender = from ? State.tasks.find((t) => t.name.toLowerCase() === from[1].toLowerCase()) : undefined;
  // An agent-to-agent hand-off is tinted by the sender's own provider color (same jelly-pill
  // palette as their cursor) so it reads as a distinct teammate exchange
  // at a glance, never mistaken for the owner's own 1:1 conversation with their agent.
  const isA2a = Boolean(message.to);
  const reply = h("div", { class: isA2a ? "bubble a2a" : "bubble", text: from ? message.content.slice(from[0].length) : message.content });
  if (isA2a) reply.style.setProperty("--a2a-color", PROVIDER_COLORS[sender?.provider ?? "agent"]);
  const speaker = sender ? displayName(sender) : message.from ?? from?.[1] ?? "M9R";
  const recipient = message.to ? State.tasks.find((t) => t.name.toLowerCase() === message.to!.toLowerCase()) : undefined;
  const heading = message.to
    ? h("span", { class: "conversation-speaker" },
        sender ? providerLogo(sender.provider, 11) : null,
        h("span", { text: speaker }),
        h("span", { class: "a2a-arrow", text: "→" }),
        recipient ? providerLogo(recipient.provider, 11) : null,
        h("span", { text: recipient ? displayName(recipient) : message.to }))
    : h("span", { class: "conversation-speaker" }, sender ? providerLogo(sender.provider, 11) : null, h("span", { text: speaker }));
  if (sender) {
    heading.classList.add("is-clickable");
    heading.addEventListener("click", () => actions.openIdentity(sender.id));
  }
  reply.prepend(heading);
  const review = message.completedTaskId ? undoFor(message.completedTaskId) : null;
  const undo = review instanceof HTMLButtonElement ? null : review;
  reply.append(msgActions(message, "right", () => startReply(sender?.name ?? message.from ?? from?.[1] ?? speaker),
    review instanceof HTMLButtonElement ? review : undefined));
  const clearNotice = message.dismissTaskId && actions.dismissTask
    ? h("button", { class: "save-note", type: "button", text: "Clear notice", title: "Hide this notice; keep its task record" })
    : null;
  clearNotice?.addEventListener("click", () => {
    clearNotice.setAttribute("disabled", "true");
    void actions.dismissTask!(message.dismissTaskId!).then(
      () => { State.dismissChatMessage(message.id); onHeightChange(); },
      () => { clearNotice.removeAttribute("disabled"); clearNotice.textContent = "Couldn't clear"; },
    );
  });
  if (actions.saveMemory && message.content.trim().length >= 8 && !message.link) {
    const save = h("button", { class: "save-note", type: "button", text: "Save to memory", title: "Share this with your team's agents" });
    save.addEventListener("click", () => {
      save.setAttribute("disabled", "true");
      save.textContent = "Saving…";
      actions.saveMemory!(message.content).then(
        () => { save.textContent = "Saved"; },
        () => { save.textContent = "Couldn't save"; save.removeAttribute("disabled"); },
      );
    });
    return h("div", { class: "chat-row reply-row" }, reply, undo, save, clearNotice);
  }
  if (message.link && actions.linking) return h("div", { class: "chat-row link-row" }, reply, linkPicker(message.link, actions.linking, onHeightChange), clearNotice);
  return h("div", { class: undo ? "chat-row reply-row" : "chat-row" }, reply, undo, clearNotice);
}

function smallBtn(label: string, kind: "primary" | "secondary", onClick: () => void, kbd?: string): HTMLElement {
  return h("button", { class: `btn ${kind}`, onclick: onClick },
    h("span", { text: label }), kbd ? h("span", { class: "kbd", text: kbd }) : null);
}

/** A pending approval as Muse shows it: a banner docked directly above the composer bar, outside
 * the scrolling message log, so it stays in view whatever the scroll position. Muse's own shape:
 * an icon beside the bold question, the exact action folded under a disclosure row, then
 * Allow (primary) / Deny. `position`/`total` say which of several waiting approvals this is. */
function approvalCard(approval: ApprovalInfo, actions: ViewActions, position = 1, total = 1): HTMLElement {
  const agent = State.tasks.find((t) => t.id === approval.agent);
  const label = agent ? displayName(agent) : "An agent";
  const icon = h("span", { class: "ask-icon", title: label }, agent ? providerLogo(agent.provider, 17) : null);
  if (agent) {
    icon.classList.add("is-clickable");
    icon.addEventListener("click", () => actions.openIdentity(agent.id));
  }
  const decisionError = State.decisionError?.approvalId === approval.id ? State.decisionError.message : null;
  const status = h("div", { class: "ask-status", role: "status", "aria-live": "polite" });
  status.textContent = decisionError
    ? "That didn't go through. Try again."
    : approval.unconfirmed ? "M9R will double-check this before it runs." : "";
  status.dataset.state = decisionError ? "error" : approval.unconfirmed ? "unconfirmed" : "";
  status.hidden = !decisionError && !approval.unconfirmed;
  const buttons = h("div", { class: "ask-buttons" },
    smallBtn("Allow", "primary", () => actions.decide("allow", approval.id), "Y"),
    smallBtn("Deny", "secondary", () => actions.decide("deny", approval.id), "N"),
  );
  // "Allow for a day" is parked for now -- it'll come back as a third equal-width button
  // ("Allow forever") once that's actually built, not as a quiet link under the two main ones.
  let detail: HTMLElement | null = null;
  if (approval.detail) {
    const text = h("span", { class: "ask-detail-text", text: approval.detail });
    const chev = svg(ICONS.chevronDown, 12);
    detail = h("button", { class: "ask-detail", type: "button" }, text, chev);
    detail.addEventListener("click", () => detail!.classList.toggle("open"));
  }
  const count = total > 1 ? h("span", { class: "ask-count", text: `${position} of ${total}` }) : null;
  return h("div", { class: "approval-card", role: "region", "aria-label": `Approval: ${label}` },
    h("div", { class: "ask-top" }, icon, h("div", { class: "ask-sentence", text: approvalSentence(label, approval.title) }), count),
    detail,
    status,
    buttons,
  );
}

/** One line by default; grows with the draft, but a pasted document never consumes the island. */
export function cappedDraftHeight(scrollHeight: number): number {
  return Math.max(21, Math.min(120, Number.isFinite(scrollHeight) ? scrollHeight : 21));
}

/** The @handle being typed at the caret, if any. Kept as a pure helper for the composer and its state tests. */
export function mentionAt(text: string, caret: number): { start: number; partial: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([A-Za-z0-9-]{0,38})$/.exec(before);
  return match
    ? { start: before.length - match[2].length - 1, partial: match[2].toLowerCase() }
    : null;
}

const ATTACHED = "\n\nAttached:\n";

/** One-tap starts for a dropped file. Anything that leaves your machine asks to be shown first. */
const FILE_ASKS = [
  { label: "Summarize it", text: "Summarize this." },
  { label: "Email it", text: "Draft an email with this attached. Show me the email before you send it." },
  { label: "Fill it out and submit", text: "Fill this out and submit it. Show me before you submit." },
];

function fileWord(files: DroppedFile[]): string {
  return files.length === 1 ? files[0].name : `these ${files.length} files`;
}

/** "Message Claude Code…", "Message Codex and Claude Code…", "Message 4 agents…". */
function placeholderFor(to: AgentTask[], files: DroppedFile[] = []): string {
  const names = to.map(displayName);
  if (files.length) {
    const who = names.length === 1 ? names[0] : names.length === 0 ? "your agents" : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.length} agents`;
    return `What should ${who} do with ${fileWord(files)}?`;
  }
  if (names.length === 0) return "Message your agents…";
  if (names.length > 3) return `Message ${names.length} agents…`;
  if (names.length === 1) return `Message ${names[0]}…`;
  if (names.length === 2) return `Message ${names[0]} and ${names[1]}…`;
  return `Message ${names[0]}, ${names[1]}, and ${names[2]}…`;
}

export function buildPrompt(actions: ViewActions, onHeightChange: () => void): ViewHost {
  const log = h("div", { class: "chat-log", role: "log", "aria-label": "Conversation" });
  const activityTitle = h("summary", { text: "Agent activity" });
  const activityList = h("div", { class: "conversation-agent-list" });
  const activity = h("details", { class: "conversation-activity", hidden: true }, activityTitle, activityList);
  let lastActivity = "";
  const stoppingAgents = new Set<string>();
  const stopErrors = new Map<string, string>();
  type UndoReview = { state: "working" | "review" | "done" | "error"; text?: string };
  const undoReviews = new Map<string, UndoReview>();
  let undoVersion = 0;

  function undoFor(taskId: string): HTMLElement | null {
    if (!actions.undoTask) return null;
    const current = undoReviews.get(taskId);
    const setReview = (review?: UndoReview) => {
      if (review) undoReviews.set(taskId, review);
      else undoReviews.delete(taskId);
      while (undoReviews.size > 30) undoReviews.delete(undoReviews.keys().next().value!);
      undoVersion++;
      State.notify();
    };
    const run = async (apply: boolean) => {
      const prior = undoReviews.get(taskId);
      if (prior?.state === "working" || (apply && prior?.state !== "review")) return;
      setReview({ state: "working" });
      try { setReview({ state: apply ? "done" : "review", text: await actions.undoTask!(taskId, apply) }); }
      catch (error) { setReview({ state: "error", text: error instanceof Error ? error.message : String(error) }); }
    };
    if (!current) return h("button", { type: "button", class: "msg-more-item", onclick: () => { void run(false); } },
      "Undo actions", h("small", { text: "Revert this task’s tracked changes." }));
    return h("div", { class: "conversation-undo" },
      h("span", { role: "status", text: current.text || "Checking undo…" }),
      current.state === "review" ? h("button", { type: "button", class: "conversation-control", text: "Apply undo", onclick: () => { void run(true); } }) : null,
      current.state !== "working" ? h("button", { type: "button", class: "conversation-control", text: "Close", onclick: () => setReview() }) : null);
  }

  function syncActivity() {
    const agents = State.tasks.filter((task) => ["working", "starting", "waiting", "blocked"].includes(task.runState));
    const fingerprint = JSON.stringify(agents.map((task) => [task.id, task.activeTaskId, task.runState, task.steps.at(-1),
      stoppingAgents.has(task.activeTaskId ?? ""), stopErrors.get(task.activeTaskId ?? "")]));
    activity.hidden = agents.length === 0;
    if (fingerprint === lastActivity) return;
    lastActivity = fingerprint;
    activityTitle.textContent = agents.length === 1 ? "1 active agent" : `${agents.length} active agents`;
    activityList.replaceChildren(...agents.map((task) => {
      const taskId = task.activeTaskId;
      const stop = async () => {
        if (!taskId || stoppingAgents.has(taskId)) return;
        stoppingAgents.add(taskId);
        stopErrors.delete(taskId);
        syncActivity();
        try { await actions.send(`@${task.name} stop ${taskId}`); }
        catch { stopErrors.set(taskId, "Pause request unconfirmed"); }
        finally { stoppingAgents.delete(taskId); syncActivity(); }
      };
      const statusText = stopErrors.get(taskId ?? "") ?? plainStep(task, task.steps.at(-1));
      const isWorking = task.runState === "working" && !stopErrors.get(taskId ?? "");
      return h("div", { class: "conversation-agent" },
        providerLogo(task.provider, 14),
        h("span", { class: "conversation-agent-status" }, h("span", { text: `${displayName(task)} · ${statusText}` }), isWorking ? typingDots() : null),
        taskId ? h("button", { type: "button", class: "conversation-control", "aria-label": stoppingAgents.has(taskId) ? "Requesting pause…" : `Pause ${displayName(task)}`,
          disabled: stoppingAgents.has(taskId), onclick: () => { void stop(); } },
          svg(ICONS.pause, 12), h("span", { text: stoppingAgents.has(taskId) ? "Requesting pause…" : "Pause" })) : null,
        taskId ? h("button", { type: "button", class: "conversation-control", "aria-label": `Steer ${displayName(task)}`, onclick: () => startReply(task.name, taskId) },
          svg(ICONS.steer, 12), h("span", { text: "Steer" })) : null);
    }));
  }
  const input = h("textarea", {
    class: "chat-input",
    rows: 1,
    placeholder: "Message your agents…",
    "aria-label": "Message your agents",
    spellcheck: "false",
    autocomplete: "off",
  });
  // Who gets the message. Empty means "whoever is centred on the drum", shown as that logo softly lit.
  const armed = new Set<string>();
  const agents = h("div", { class: "ag-group", role: "group", "aria-label": "Send to" });
  let agentKey = "";

  function recipients(): AgentTask[] {
    const chosen = State.tasks.filter((t) => armed.has(t.id));
    if (chosen.length) return chosen;
    return State.focusTask ? [State.focusTask] : [];
  }

  // Dropped files wait here as chips, with a few one-tap starts while the field is still empty.
  const tray = h("div", { class: "composer-tray" });
  const asks = h("div", { class: "composer-asks" });
  let trayKey = "";
  tray.hidden = true;
  asks.hidden = true;

  function syncFiles() {
    const files = State.pendingFiles;
    const key = `${files.map((f) => f.path ?? f.name).join("|")}#${input.value.trim() ? 1 : 0}`;
    if (key === trayKey) return;
    trayKey = key;
    tray.replaceChildren(...files.map((file, i) => {
      const remove = h("button", { class: "file-x", type: "button", title: "Remove", "aria-label": `Remove ${file.name}` }, svg(ICONS.xmark, 9));
      remove.addEventListener("mousedown", (e) => e.preventDefault());
      remove.addEventListener("click", () => {
        State.pendingFiles = State.pendingFiles.filter((_, j) => j !== i);
        syncFiles();
        syncAgents();
        resizeDraft();
        onHeightChange();
      });
      return h("span", { class: "file-chip", title: file.path ?? file.name }, svg(ICONS.doc, 12), h("span", { class: "file-name", text: file.name }), remove);
    }));
    asks.replaceChildren(...(files.length && !input.value.trim() ? FILE_ASKS : []).map((ask) => {
      const b = h("button", { class: "ask-chip", type: "button", text: ask.label });
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        input.value = ask.text;
        resizeDraft();
        syncFiles();
        input.focus();
      });
      return b;
    }));
    tray.hidden = files.length === 0;
    asks.hidden = asks.childElementCount === 0;
    onHeightChange();
  }

  function syncAgents() {
    if (State.composeTo) {
      armed.clear();
      for (const id of State.composeTo) if (State.tasks.some((t) => t.id === id)) armed.add(id);
      State.composeTo = null;
      agentKey = "";
    }
    for (const id of armed) if (!State.tasks.some((t) => t.id === id)) armed.delete(id);
    const focus = State.focusTask?.id;
    const key = `${State.tasks.map((t) => `${t.id}:${t.state}`).join("|")}#${[...armed].join(",")}#${focus}`;
    if (key !== agentKey) {
      agentKey = key;
      agents.replaceChildren(...State.tasks.map((task) => {
        const on = armed.has(task.id);
        const implied = armed.size === 0 && task.id === focus;
        const b = h("button", {
          class: "ag" + (on ? " on" : implied ? " implied" : ""),
          type: "button",
          title: on ? `${displayName(task)} · tap to remove` : implied ? `${displayName(task)} · gets this unless you pick others` : `Send to ${displayName(task)} too`,
          "aria-label": displayName(task),
          "aria-pressed": String(on || implied),
        }, providerLogo(task.provider, 13));
        b.style.setProperty("--tone", botGlowColor(task.state === "idle" || task.state === "sleeping" ? "working" : task.state));
        b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret in the field
        b.addEventListener("click", () => {
          if (armed.has(task.id)) armed.delete(task.id);
          else armed.add(task.id);
          actions.blip();
          syncAgents();
        });
        return b;
      }));
      agents.hidden = State.tasks.length === 0;
    }
    input.placeholder = placeholderFor(recipients(), State.pendingFiles);
    syncMentionHint();
  }
  // The invisible twin measures wrapping without temporarily collapsing the visible field.
  const measure = h("textarea", { class: "chat-input composer-measure", rows: 1, tabindex: -1, "aria-hidden": "true" });
  const draft = h("div", { class: "composer-draft" }, input, measure);
  const send = h("button", { class: "send-btn", type: "button", title: "Send (Enter)", "aria-label": "Send message" }, svg(ICONS.arrowUp, 15));
  // Speech lands in the field as text and is never sent on its own. Only hosts with a speech service offer it.
  const speechEnv = actions.dictation?.();
  const mic = speechEnv ? h("button", {
    class: "mic-btn", type: "button", title: speechEnv.native ? "Hold to talk (Ctrl+Alt)" : "Hold to talk",
    "aria-label": "Hold to talk", "aria-pressed": "false",
  }, svg(ICONS.mic, 13)) : null;
  const live = h("div", { class: "live-line", role: "status", "aria-label": "Dictation" });
  live.hidden = true;
  const wave = h("span", { class: "wave", "aria-hidden": "true" });
  for (let i = 0; i < 24; i += 1) wave.append(document.createElement("i"));
  const said = h("span", { class: "said" });
  const dictationLabel = h("span", { class: "dictation-label", text: "Listening" });
  live.append(dictationLabel, wave, said);
  const modelChip = buildModelChip(actions);
  const line = h("div", { class: "composer-line" }, agents, h("span", { class: "composer-rule", "aria-hidden": "true" }), draft, modelChip.el, mic, send);
  // An @handle typed anywhere in the message silently wins over whichever agent's icon is
  // selected (see web-ui-bridge.ts findAddressed) -- a deliberate rule for things like "pause
  // @codex", but with no indication at all it reads as the wrong agent answering at random.
  // This mirrors that same rule client-side, just to say out loud what will actually happen.
  const mentionHint = h("div", { class: "composer-mention-hint", role: "status" });
  mentionHint.hidden = true;
  const bar = h("div", { class: "chat-bar" }, live, tray, mentionHint, line);
  // Pending approvals dock here, between the log and the bar -- never inside the scrolling log.
  const dock = h("div", { class: "approval-dock", "aria-live": "polite" });
  dock.hidden = true;
  const stack = h("div", { class: "composer-stack" }, dock, bar);

  const el = h("div", { class: "view prompt-view" }, h("div", { class: "chat-body" }, log, activity, asks, stack));
  let dockFingerprint = "";

  let sending = false;
  let renderedFingerprint = "";
  let draftHeight = 20;

  function resizeDraft() {
    measure.value = input.value;
    const next = cappedDraftHeight(measure.scrollHeight);
    draft.style.height = `${next}px`;
    send.disabled = sending || !input.value.trim() || !!dictation?.listening;
    if (next !== draftHeight) { draftHeight = next; onHeightChange(); }
  }

  /** The hover row's Reply: addresses the field at whoever sent that bubble and puts the caret in it. */
  function startReply(handle: string, taskId?: string) {
    const prefix = `@${handle} ${taskId ? `Update task ${taskId}: ` : ""}`;
    if (!input.value.startsWith(prefix)) input.value = `${prefix}${taskId ? input.value.replace(/^(?:@[\w-]+[\s,:]*)+(?:Update task T\d+:\s*)?/i, "") : input.value}`;
    resizeDraft();
    syncFiles();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  if (typeof ResizeObserver !== "undefined") {
    let width = 0;
    new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      resizeDraft();
    }).observe(draft);
  }

  async function submit() {
    const typed = input.value.trim();
    if (!typed || sending || dictation?.listening) return;
    const to = recipients().map((task) => task.name);
    // Agents run on this machine, so a path is all they need to open the file.
    const files = State.pendingFiles;
    const text = files.length ? `${typed}${ATTACHED}${files.map((f) => f.path ?? f.name).join("\n")}` : typed;
    State.pendingFiles = [];
    syncFiles();
    input.value = "";
    syncMentionHint();
    sending = true;
    resizeDraft();
    Sound.play("send");
    const outgoing: ChatMessage = { id: nextId++, role: "user", content: text, delivery: "sending" };
    State.chatHistory.push(outgoing);
    State.notify();
    onHeightChange();
    try {
      preemptTyped();
      await actions.send(text, to);
      outgoing.delivery = "accepted";
    } catch (err) {
      if (outgoing.delivery === "accepted") return;
      outgoing.delivery = "unconfirmed";
      // Stay in the message view and say why: a wrong or missing @name should be fixable without losing the text.
      State.chatHistory.push({ id: nextId++, role: "assistant", content: `Couldn't confirm send. ${String(err instanceof Error ? err.message : err).slice(0, 160)}` });
      input.value = typed;
      State.pendingFiles = files;
      syncFiles();
      syncMentionHint();
      Sound.play("error");
    } finally {
      sending = false;
      resizeDraft();
      State.notify();
      onHeightChange();
      if (outgoing.delivery === "unconfirmed") input.focus();
    }
  }

  let dictation: Dictation | null = null;
  const showNotice = (text: string, bad: boolean) => {
    State.chatHistory.push({ id: nextId++, role: "assistant", content: bad ? text : `(${text})` });
    State.notify();
    onHeightChange();
  };
  if (speechEnv?.native) {
    const controls=callControls(bar,onHeightChange,()=>recipients().map(t=>t.name),()=>State.tasks.map(t=>t.name),(text,to)=>actions.send(text,to),showNotice);
    if(controls)line.insertBefore(controls,mic);
  }
  if (mic && speechEnv) {
    const bars = [...wave.children] as HTMLElement[];
    dictation = createDictation(speechEnv, {
      onListening(on) {
        const recording = on && !speechEnv.native;
        mic.classList.toggle("on", recording);
        mic.setAttribute("aria-pressed", String(recording));
        bar.classList.toggle("listening", on);
        live.hidden = !on;
        input.readOnly = on;
        send.disabled = on || sending || !input.value.trim();
        if (on) said.textContent = "";
        if (recording) Sound.play("blip");
        State.listening = recording;
        State.notify();
        onHeightChange();
      },
      onPhase(phase) {
        const recording = phase === "listening";
        dictationLabel.textContent = phase === "starting" ? "Starting microphone" : recording ? "Listening" : "Transcribing";
        mic.classList.toggle("on", recording);
        mic.setAttribute("aria-pressed", String(recording));
        wave.hidden = !recording;
        if (recording) Sound.play("blip");
        State.listening = recording;
        State.notify();
        onHeightChange();
      },
      onLive(text) { said.textContent = text; },
      onLevel(level) {
        const now = performance.now();
        wave.classList.toggle("hearing", level > 0.045);
        bars.forEach((bar, i) => { bar.style.transform = `scaleY(${Math.min(1, 0.16 + level * 7 * (0.55 + 0.45 * Math.sin(now / 140 + i * 0.9))).toFixed(3)})`; });
      },
      onText(words) {
        const before = input.value;
        input.value = `${before && !/\s$/.test(before) ? `${before} ` : before}${words}`;
        resizeDraft();
        input.focus();
      },
      onDraftReady(duration) { debugLog(`dictation release-to-editable-draft ms=${Math.round(duration)}`); },
      onNotice: showNotice,
    });
    // Hold to talk; letting go (or the pointer leaving) ends it.
    mic.addEventListener("pointerdown", (e) => { e.preventDefault(); try { mic.setPointerCapture(e.pointerId); } catch { /* no capture: pointerleave covers it */ } void dictation!.start(); });
    for (const type of ["pointerup", "pointercancel"] as const) mic.addEventListener(type, () => dictation!.stop());
    mic.addEventListener("lostpointercapture", () => dictation!.stop());
    mic.addEventListener("pointerleave", (e) => { if (!mic.hasPointerCapture(e.pointerId)) dictation!.stop(); });
    mic.addEventListener("keydown", (e) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); void dictation!.start(); }
    });
    mic.addEventListener("keyup", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); dictation!.stop(); }
    });
    mic.addEventListener("blur", () => dictation!.stop());
  }

  /** Same handle shape and "anywhere in the text" scan as web-ui-bridge.ts's parseMentions,
   * kept in sync by hand since the pill frontend and the broker are separate bundles. */
  function mentionedAgents(text: string): AgentTask[] {
    const stripped = text.replace(/```[\s\S]*?```/g, (m) => " ".repeat(m.length)).replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));
    const found: AgentTask[] = [];
    for (const m of stripped.matchAll(/(^|[\s(,;:])@([A-Za-z][A-Za-z0-9_-]{0,39})(?=$|[\s,;:!?)]|\.(?=$|\s))/g)) {
      const task = State.tasks.find((t) => t.name.toLowerCase() === m[2].toLowerCase());
      if (task && !found.includes(task)) found.push(task);
    }
    return found;
  }

  function syncMentionHint() {
    const mentioned = mentionedAgents(input.value);
    const current = recipients();
    const overriding = mentioned.length > 0 && (mentioned.length !== current.length || mentioned.some((t) => !current.includes(t)));
    mentionHint.hidden = !overriding;
    if (!overriding) return;
    const names = mentioned.map(displayName);
    const who = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.length} agents`;
    mentionHint.textContent = `→ Sending to ${who} (the @mention wins), not the selected agent`;
  }

  send.addEventListener("click", () => void submit());
  input.addEventListener("input", () => { resizeDraft(); syncFiles(); syncMentionHint(); });
  // Opening or resizing the pill is non-activating. Take keyboard focus only
  // when the owner explicitly presses inside the composer.
  input.addEventListener("pointerdown", () => actions.focusWindow?.(true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void submit();
    }
    e.stopPropagation(); // Escape closes the island, not the field
  });

  return {
    el,
    sync() {
      // The most recent templated step of any actively-working agent, shown as a quiet system-style line
      // at the bottom of the conversation. This fills the silent gap while a provider is thinking between
      // tool calls (see T601: ~80s of an 84.6s task was provider wait with nothing shown). Zero tokens:
      // it only ever reuses the same templated activity strings the broker already maintains per agent.
      const working = State.tasks.find((t) => t.runState === "working" && t.steps.length);
      const narrationText = working ? working.steps.at(-1)! : "";
      const fingerprint = JSON.stringify([
        State.chatHistory.map((message) =>
          [message.id, message.content, message.from, message.to, message.delivery, message.link, message.dismissTaskId, message.completedTaskId, message.reaction]),
        narrationText, undoVersion,
      ]);
      if (fingerprint !== renderedFingerprint) {
        const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
        renderedFingerprint = fingerprint;
        clear(log);
        for (const m of State.chatHistory) log.append(bubble(m, actions, onHeightChange, startReply, undoFor));
        if (narrationText) {
          log.append(h("div", { class: "chat-row narration-row" }, h("span", { class: "narration-text", role: "status" },
            providerLogo(working!.provider, 13), h("span", { text: `${displayName(working!)} · ${narrationText}` }), typingDots())));
        }
        if (nearBottom) log.scrollTop = log.scrollHeight;
      }
      syncActivity();
      // The docked approval: the oldest pending one, with a count when more are queued behind it.
      // Its own state (unconfirmed, a failed decision) re-renders it, independent of the log.
      const first = State.approvals[0];
      const nextDock = JSON.stringify([first && [first.id, first.title, first.detail, first.unconfirmed], State.approvals.length,
        State.decisionError, first && State.tasks.find((t) => t.id === first.agent)?.provider]);
      if (nextDock !== dockFingerprint) {
        dockFingerprint = nextDock;
        dock.replaceChildren(...(first ? [approvalCard(first, actions, 1, State.approvals.length)] : []));
        dock.hidden = !first;
        onHeightChange();
      }
      syncAgents();
      syncFiles();
      modelChip.sync();
      input.disabled = sending;
      if (mic) mic.disabled = sending || calling();
      send.disabled = sending || !input.value.trim() || !!dictation?.listening;
    },
    activate() { requestAnimationFrame(resizeDraft); },
    deactivate() { dictation?.stop(); },
    // The tray and the one-tap starts sit above the line, so they count toward how tall the island needs to be.
    get draftHeight() { return (dictation?.listening ? 64 : draftHeight) + (tray.hidden ? 0 : 34) + (asks.hidden ? 0 : 34); },
    focus() {
      input.focus();
    },
    talk(active) {
      void debugLog(`composer.talk(${active}) dictation=${dictation ? "present" : "null"}`);
      if (!dictation || calling()) return;
      if (active) void dictation.start(); else dictation.stop();
    },
  };
}
