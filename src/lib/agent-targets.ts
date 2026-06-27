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
    label: "Claude Code",
    getSessionCopy:
      "Copy or export the relevant session text. Include the user request, agent responses, tool calls, terminal output, errors, file edits, and final answer if available.",
    installFormats: ["claude"],
    installExplanation:
      "Use this when you want Claude Code to load these project instructions in future sessions.",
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
      "Copy the relevant transcript or local session output. Include commands, errors, file changes, and final response if available.",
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
  // Claude Code: ⏺ tool bullets, "claude code", CLAUDE.md, anthropic models.
  if (/⏺|claude code|claude-(?:opus|sonnet|haiku)|claude\.md/.test(text ?? "")) {
    return "claude-code";
  }
  // Codex: codex CLI / OpenAI codex references.
  if (/\bcodex\b/.test(t)) return "codex";
  return null;
}
