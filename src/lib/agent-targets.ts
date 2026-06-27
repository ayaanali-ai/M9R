/**
 * Agent targets — OathLock Guided Analyze Flow
 * ----------------------------------------------------------------------------
 * One source of truth for the coding agents OathLock works *beside* (never
 * instead of): how to get a session out of them, and how to install the
 * generated workspace rules back into them.
 *
 * Pure data + a light auto-detector. No IO. Imported by the guided flow UI, the
 * rule-install panel, and the tests that guard this copy.
 */

import type { AgentKind } from "@/lib/trace-handoff";
import type { RulesFileFormat } from "@/lib/rules-file-generator";

export type { AgentKind };

export interface AgentInfo {
  kind: AgentKind;
  /** Short display name used in the UI ("session", never "trace"-first). */
  label: string;
  /** "How do I get a session?" practical copy. */
  getSessionCopy: string;
  /**
   * Export formats to surface for installing rules into THIS agent, in order.
   * Empty for "other" (uses the generic copy block).
   */
  installFormats: RulesFileFormat[];
  /** Short, plain explanation of when/why to use this export. */
  installExplanation: string;
}

/** Always-shown safety line on the "how to get a session" drawer. */
export const SESSION_SAFETY_NOTE =
  "Do not upload secrets, customer data, or code you are not allowed to share.";

export const AGENTS: AgentInfo[] = [
  {
    kind: "claude-code",
    label: "Claude Code CLI",
    getSessionCopy:
      "Inside Claude Code, use /export [filename] to export the current conversation as readable plain text. You can also paste the visible terminal session if that is easier. Include the user request, tool calls, terminal output, errors, file edits, and final answer if available. Advanced users can upload local JSONL session files if they know where Claude Code stores them.",
    installFormats: ["claude"],
    installExplanation:
      "Use this when you want Claude Code to load these project instructions in future sessions.",
  },
  {
    kind: "claude-app",
    label: "Claude Desktop / web",
    getSessionCopy:
      "Copy the relevant conversation text manually and paste it here. If you use Claude's account data export from Settings → Privacy, it may include broader chat history, so review and extract only the session you want OathLock to analyze.",
    installFormats: ["plain"],
    installExplanation:
      "Use this when you want to paste the active rules directly into your next Claude conversation.",
  },
  {
    kind: "cursor",
    label: "Cursor",
    getSessionCopy:
      "Copy the relevant Agent, Composer, or Chat session text. Include command output, errors, edits, and final summary if available.",
    installFormats: ["cursor", "agents"],
    installExplanation:
      "Use this when you want Cursor to carry these active workspace rules into future sessions.",
  },
  {
    kind: "codex",
    label: "Codex",
    getSessionCopy:
      "Copy the relevant session transcript or local session output. Include commands, errors, file changes, and final response if available.",
    installFormats: ["agents"],
    installExplanation:
      "Use this when you want Codex to read these instructions before working in the repo.",
  },
  {
    kind: "other",
    label: "Other / unknown",
    getSessionCopy:
      "Paste any coding-agent transcript. OathLock will parse what it can and label evidence confidence honestly.",
    installFormats: ["plain"],
    installExplanation:
      "Use this when you want to paste the active rules directly into the next agent session.",
  },
];

const BY_KIND = new Map<AgentKind, AgentInfo>(AGENTS.map((a) => [a.kind, a]));

/**
 * Normalize legacy / external agent identifiers to a current AgentKind.
 * Older data used `claude_code` (and a collapsed `claude`) — both map to the
 * Claude Code CLI path for backwards compatibility.
 */
export function normalizeAgentKind(kind: string | null | undefined): AgentKind {
  switch ((kind ?? "").trim().toLowerCase()) {
    case "claude-code":
    case "claude_code":
    case "claudecode":
    case "claude":
      return "claude-code";
    case "claude-app":
    case "claude_app":
    case "claude-desktop":
    case "claude-web":
      return "claude-app";
    case "cursor":
      return "cursor";
    case "codex":
      return "codex";
    default:
      return "other";
  }
}

export function agentInfo(kind: AgentKind): AgentInfo {
  return BY_KIND.get(kind) ?? AGENTS[AGENTS.length - 1];
}

/**
 * Best-effort auto-detect of which agent produced a session from its text.
 * Returns null when nothing is distinctive enough — the user always overrides.
 */
export function detectAgentFromText(text: string): AgentKind | null {
  const t = (text ?? "").toLowerCase();
  if (!t.trim()) return null;

  // Cursor: Composer / "RunTerminalCmd" / .cursor references.
  if (/\bcursor\b|composer|runterminalcmd|\.cursor\/rules/.test(t)) return "cursor";
  // Claude Code CLI: ⏺ tool bullets, "claude code", CLAUDE.md, /export, JSONL
  // session paths, or terminal tool-call markers. These are specific to the CLI.
  if (
    /⏺|claude code|claude\.md|\/export\b|\.jsonl\b|\bbash\(|\btool_use\b|\$ npm |\$ git /i.test(
      text ?? "",
    )
  ) {
    return "claude-code";
  }
  // Codex: codex CLI / OpenAI codex references.
  if (/\bcodex\b/.test(t)) return "codex";
  // Generic Claude conversation WITHOUT tool/terminal markers — most likely the
  // Claude Desktop / web app. Detect only on an explicit Claude/Anthropic marker
  // so we don't over-detect arbitrary prose.
  if (/\bclaude\b|\banthropic\b|claude-(?:opus|sonnet|haiku|fable)/.test(t)) {
    return "claude-app";
  }
  return null;
}
