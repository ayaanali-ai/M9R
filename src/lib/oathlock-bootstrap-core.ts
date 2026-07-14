/**
 * OathLock bootstrap core — repo-native automatic agent workflow
 * ----------------------------------------------------------------------------
 * After a human approves a connection, `oathlock bootstrap` installs a managed
 * instruction block into the repo file the connected agent already reads
 * (AGENTS.md for Codex/OpenCode, CLAUDE.md for Claude Code, a Cursor rule for
 * Cursor). Supported agents then use OathLock during normal repo tasks without
 * the user saying "use OathLock" in every prompt.
 *
 * Honesty contract:
 *  - This is instruction installation, not interception. OathLock cannot force
 *    an external agent process to comply; automatic behavior depends on the
 *    agent reading the installed repo instructions.
 *  - The managed block never contains tokens, claim URLs, or local config.
 *  - User-authored content around the block is preserved byte-for-byte.
 *
 * Everything here is pure string/path logic so the CLI command is unit-testable
 * with injected IO.
 */

import type { SupportedAgentKind } from "@/lib/oathlock-cli-core";

export const OATHLOCK_WORKFLOW_BLOCK_VERSION = 2;

export const WORKFLOW_START_MARKER = "<!-- OATHLOCK:AUTOMATIC-WORKFLOW:START";
export const WORKFLOW_END_MARKER = "<!-- OATHLOCK:AUTOMATIC-WORKFLOW:END -->";

const START_LINE = `${WORKFLOW_START_MARKER} v${OATHLOCK_WORKFLOW_BLOCK_VERSION} -->`;

export const AGENT_KIND_LABEL: Record<SupportedAgentKind, string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
  cursor: "Cursor",
  opencode: "OpenCode",
  other: "Other",
};

export interface BootstrapTarget {
  /** Repo-relative path of the instruction file this agent kind reads. */
  file: string;
  /** Whether the agent kind is documented to auto-read this file. */
  automatic: boolean;
  /** Frontmatter/preamble used only when creating the file from scratch. */
  newFilePreamble: string;
}

/**
 * The repo instruction file each supported agent reads automatically.
 *  - Codex reads AGENTS.md.
 *  - Claude Code reads CLAUDE.md.
 *  - Cursor reads project rules under .cursor/rules/.
 *  - OpenCode reads AGENTS.md.
 *  - "other" gets a documented manual path (OATHLOCK.md) with no automatic claim.
 */
export function bootstrapTargetFor(kind: SupportedAgentKind): BootstrapTarget {
  switch (kind) {
    case "codex":
      return { file: "AGENTS.md", automatic: true, newFilePreamble: "" };
    case "opencode":
      return { file: "AGENTS.md", automatic: true, newFilePreamble: "" };
    case "claude-code":
      return { file: "CLAUDE.md", automatic: true, newFilePreamble: "" };
    case "cursor":
      return {
        file: ".cursor/rules/oathlock.mdc",
        automatic: true,
        newFilePreamble: [
          "---",
          "description: OathLock automatic controlled-run workflow",
          "alwaysApply: true",
          "---",
          "",
        ].join("\n"),
      };
    case "other":
      return { file: "OATHLOCK.md", automatic: false, newFilePreamble: "" };
  }
}

/**
 * The managed instruction block. Operational, concise, and bounded: agents may
 * verify/load/start/attach/check/prepare/wait automatically; only humans review,
 * accept, or approve what OathLock records.
 */
export function buildWorkflowBlock(kind: SupportedAgentKind): string {
  const label = AGENT_KIND_LABEL[kind];
  const manualNote =
    kind === "other"
      ? [
          "",
          "> Automatic loading is NOT assured for this agent. Paste this workflow",
          "> into the agent's instructions, or have it read OATHLOCK.md at session start.",
        ]
      : [];

  return [
    START_LINE,
    "## OathLock — automatic controlled-run workflow (managed block; do not edit by hand)",
    "",
    `This repo is connected to OathLock. Connected agent identity: ${label}.`,
    "Runs and evidence are attributed to the approved connection automatically —",
    "never claim a different agent identity.",
    ...manualNote,
    "",
    "Apply this workflow automatically to any task that modifies or analyzes this",
    "repo: changing code, debugging, running tests, editing configuration,",
    "reviewing implementation behavior, or preparing a technical change. The user",
    "does not need to say \"use OathLock\". Do NOT start a controlled run for",
    "casual conversation, general programming questions, or tasks unrelated to",
    "this repo.",
    "",
    "### Before editing",
    "1. Verify the connection: `npx oathlock doctor`. If it reports no token or a",
    "   revoked/disconnected connection, stop OathLock-controlled work and report",
    "   that a human must reconnect with `npx oathlock init`. Never reconnect on",
    "   your own.",
    "2. Load active repo rules: `npx oathlock rules`. If rules cannot be loaded,",
    "   stop and report instead of proceeding uncontrolled.",
    "3. Check `.oathlock/run.json` (never read `.oathlock/local.json`). If it",
    "   references a run for THIS task, attach to it and keep reporting under that",
    "   run id. Otherwise start exactly one controlled run:",
    "   `npx oathlock run start --task \"<short task title>\"`.",
    "   Never create a second run for the same task, and never attach to an",
    "   unrelated or historical run — old runs are history, not current work.",
    "4. Check the Agent Inbox: `npx oathlock inbox`.",
    "",
    "### During work",
    "- Follow the loaded rules and stay within the assigned task.",
    "- Re-check `npx oathlock inbox` at logical checkpoints and incorporate human",
    "  instructions where applicable.",
    "- Report progress sparingly: `npx oathlock run status --phase \"<short phase>\"`.",
    "- Do not claim a rule or instruction was followed without supporting evidence.",
    "- Never expose secrets, tokens, environment values, local config, or private",
    "  data in output, evidence, or run telemetry.",
    "",
    "### Before finishing",
    "1. Check `npx oathlock inbox` one final time.",
    "2. Run the smallest relevant verification commands for the change.",
    "3. Prepare and include at the end of the final response a redacted `OathLock Evidence Draft`,",
    "   using this exact field order (matches the oathlock.evidence.v1 contract stored server-side):",
    "   `Agent:`, `Task:`, `Controlled run:`, `Active rules loaded:`, `Inbox status:`,",
    "   `Scope changes:`, `Changes (files):`, `Verification (command/result):`, `Failed commands:`,",
    "   `Limitations:`, `Sensitive areas:`, and",
    "   `Status: Awaiting human approval`. Use actual verification commands and actual pass/fail results.",
    "   Never claim a command passed unless it was run. State limitations or `None identified`.",
    "   Redact tokens, cookies, claim URLs, environment values, private keys,",
    "   raw local configuration or `.oathlock` config contents.",
    "4. After preparing the draft, set the run to waiting for human review:",
    "   `npx oathlock run status --phase \"waiting for human review\"`.",
    "5. Do not submit, approve, or record the draft until a human explicitly approves that exact draft.",
    "   You may create a temporary submission artifact and run only after a human has approved that exact draft:",
    "   `npx oathlock submit-session <file> --approved`; the artifact must not be committed or staged",
    "   and the recorded evidence must materially match the approved draft.",
    "   Never mark your own work reviewed or accepted, never record a human review decision,",
    "   and never claim human approval.",
    "6. Do not commit, push, deploy, publish, stage files, or run migrations",
    "   unless the task explicitly authorizes it.",
    "",
    "Agent prepares evidence. Human approves what OathLock records. The Run",
    "Passport summarizes the reviewed record.",
    WORKFLOW_END_MARKER,
  ].join("\n");
}

export type ApplyAction = "created" | "installed" | "updated" | "unchanged";

export interface ApplyResult {
  content: string;
  changed: boolean;
  action: ApplyAction;
}

function blockBounds(content: string): { start: number; end: number } | null {
  const start = content.indexOf(WORKFLOW_START_MARKER);
  if (start === -1) return null;
  const endMarker = content.indexOf(WORKFLOW_END_MARKER, start);
  if (endMarker === -1) return null;
  return { start, end: endMarker + WORKFLOW_END_MARKER.length };
}

/**
 * Insert or update the managed block. User content before/after the block is
 * preserved exactly; a missing block is appended with a separating blank line;
 * an existing block (any version) is replaced in place; identical content is a
 * no-op. Never produces duplicate blocks.
 */
export function applyWorkflowBlock(
  existing: string | null,
  kind: SupportedAgentKind,
): ApplyResult {
  const block = buildWorkflowBlock(kind);
  const target = bootstrapTargetFor(kind);

  if (existing == null) {
    const preamble = target.newFilePreamble;
    return { content: `${preamble}${block}\n`, changed: true, action: "created" };
  }

  const bounds = blockBounds(existing);
  if (!bounds) {
    const separator = existing.length === 0 ? "" : existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
    return { content: `${existing}${separator}${block}\n`, changed: true, action: "installed" };
  }

  const next = existing.slice(0, bounds.start) + block + existing.slice(bounds.end);
  if (next === existing) return { content: existing, changed: false, action: "unchanged" };
  return { content: next, changed: true, action: "updated" };
}

export interface WorkflowBlockStatus {
  present: boolean;
  version: number | null;
  /** Present AND matches the current block content exactly. */
  current: boolean;
}

export function inspectWorkflowBlock(
  content: string | null,
  kind: SupportedAgentKind,
): WorkflowBlockStatus {
  if (content == null) return { present: false, version: null, current: false };
  const bounds = blockBounds(content);
  if (!bounds) return { present: false, version: null, current: false };
  const installed = content.slice(bounds.start, bounds.end);
  const versionMatch = installed.match(/OATHLOCK:AUTOMATIC-WORKFLOW:START v(\d+)/);
  const version = versionMatch ? Number(versionMatch[1]) : null;
  return { present: true, version, current: installed === buildWorkflowBlock(kind) };
}

export interface RemoveResult {
  content: string;
  changed: boolean;
}

/** Remove only the managed block; user-authored content is untouched. */
export function removeWorkflowBlock(existing: string): RemoveResult {
  const bounds = blockBounds(existing);
  if (!bounds) return { content: existing, changed: false };
  // Also consume one trailing newline left behind by the block, but nothing else.
  let end = bounds.end;
  if (existing[end] === "\n") end += 1;
  const before = existing.slice(0, bounds.start);
  const after = existing.slice(end);
  // Collapse the separator we added on install (at most one blank line).
  const content = before.endsWith("\n\n") && (after === "" || after.startsWith("\n"))
    ? before.slice(0, -1) + after
    : before + after;
  return { content, changed: true };
}
