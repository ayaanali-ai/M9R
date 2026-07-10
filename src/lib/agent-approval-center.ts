import {
  AGENT_KINDS,
  selectCurrentRun,
  type AgentKindKey,
  type AgentView,
  type WsRule,
  type WsRun,
} from "@/lib/agent-workspace-data";
import type { RunPassport } from "@/lib/run-passport-service";

export const DEFAULT_APPROVAL_LIMIT = 5;

export type ApprovalType = "rule" | "evidence" | "passport" | "run" | "instruction";
export type ApprovalPriority = "critical" | "high" | "medium" | "low";
export type ApprovalActionKind =
  | "promote_rule"
  | "delete_rule_draft"
  | "view_details"
  | "review_run_passport"
  | "view_run_passport"
  | "submit_evidence"
  | "record_review_decision"
  | "view_instruction"
  | "copy_inbox_command";

export interface ApprovalAction {
  kind: ApprovalActionKind;
  label: string;
}

export interface ApprovalItemMetadata {
  rule_id?: string;
  passport_status?: RunPassport["passport_status"] | "missing_evidence";
  instruction_id?: string;
  instruction_text?: string;
}

export interface ApprovalItem {
  approval_id: string;
  agent_id: AgentKindKey;
  agent_label: string;
  connection_id: string | null;
  run_id: string | null;
  type: ApprovalType;
  title: string;
  description: string;
  created_at: string;
  priority: ApprovalPriority;
  status: string;
  primary_action: ApprovalAction;
  secondary_actions: ApprovalAction[];
  metadata: ApprovalItemMetadata;
}

export interface ApprovalInstruction {
  id: string;
  connection_id: string;
  instruction: string;
  status: "queued" | "pulled";
  created_at: string;
  pulled_at: string | null;
}

export interface ApprovalCounts {
  total: number;
  rules: number;
  evidence: number;
  passports: number;
  runs: number;
  instructions: number;
}

export interface AgentApprovalCenter {
  approvals: ApprovalItem[];
  counts: ApprovalCounts;
  by_agent: Record<AgentKindKey, number>;
}

const PRIORITY_RANK: Record<ApprovalPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const PASSPORT_ATTENTION = new Set<RunPassport["passport_status"]>([
  "blocked_or_failed",
  "missing_evidence",
  "needs_review",
]);

function timestamp(value: string | null | undefined, fallback: string): string {
  return value && Number.isFinite(Date.parse(value)) ? value : fallback;
}

function taskTitle(run: WsRun | undefined, passport?: RunPassport): string {
  return run?.task_title?.trim() || passport?.task?.trim() || "Untitled run";
}

function ruleApproval(agent: AgentView, rule: WsRule, fallbackCreatedAt: string): ApprovalItem {
  return {
    approval_id: `rule:${rule.id}`,
    agent_id: agent.key,
    agent_label: agent.label,
    connection_id: agent.connectionId,
    run_id: null,
    type: "rule",
    title: `Rule needs review: ${rule.title}`,
    description: "This draft stays unavailable to agents until a human promotes it.",
    created_at: timestamp(rule.createdAt, fallbackCreatedAt),
    priority: "medium",
    status: "needs_review",
    primary_action: { kind: "promote_rule", label: "Promote to active" },
    secondary_actions: [
      { kind: "delete_rule_draft", label: "Delete draft" },
      { kind: "view_details", label: "View details" },
    ],
    metadata: { rule_id: rule.id },
  };
}

function evidenceApproval(
  agent: AgentView,
  run: WsRun,
  passport: RunPassport,
  fallbackCreatedAt: string,
): ApprovalItem {
  return {
    approval_id: `evidence:${run.id}`,
    agent_id: agent.key,
    agent_label: agent.label,
    connection_id: agent.connectionId,
    run_id: run.id,
    type: "evidence",
    title: `Agent evidence ready for approval: ${taskTitle(run, passport)}`,
    description: "Review what the agent prepared and decide what OathLock records.",
    created_at: timestamp(passport.submitted_at, timestamp(run.last_seen_at, fallbackCreatedAt)),
    priority: "high",
    status: "awaiting_review",
    primary_action: { kind: "review_run_passport", label: "Review Run Passport" },
    secondary_actions: [
      { kind: "record_review_decision", label: "Add review decision" },
    ],
    metadata: { passport_status: passport.passport_status },
  };
}

function passportApproval(
  agent: AgentView,
  run: WsRun,
  passport: RunPassport,
  fallbackCreatedAt: string,
): ApprovalItem {
  const blocked = passport.passport_status === "blocked_or_failed";
  return {
    approval_id: `passport:${run.id}`,
    agent_id: agent.key,
    agent_label: agent.label,
    connection_id: agent.connectionId,
    run_id: run.id,
    type: "passport",
    title: `Run Passport needs attention: ${passport.passport_status.replaceAll("_", " ")}`,
    description: "Review the Run Passport and record the human decision.",
    created_at: timestamp(passport.submitted_at, timestamp(run.last_seen_at, fallbackCreatedAt)),
    priority: blocked ? "critical" : "medium",
    status: passport.passport_status,
    primary_action: { kind: "view_run_passport", label: "View Run Passport" },
    secondary_actions: passport.latest_session_id
      ? [{ kind: "record_review_decision", label: "Add review decision" }]
      : [{ kind: "submit_evidence", label: "Approve agent evidence" }],
    metadata: { passport_status: passport.passport_status },
  };
}

function missingEvidenceApproval(
  agent: AgentView,
  run: WsRun,
  fallbackCreatedAt: string,
): ApprovalItem {
  return {
    approval_id: `passport:${run.id}`,
    agent_id: agent.key,
    agent_label: agent.label,
    connection_id: agent.connectionId,
    run_id: run.id,
    type: "passport",
    title: "Run Passport needs attention: missing agent evidence",
    description: "Ask the agent to prepare a redacted evidence summary for human approval.",
    created_at: timestamp(run.started_at, timestamp(run.last_seen_at, fallbackCreatedAt)),
    priority: "medium",
    status: "missing_evidence",
    primary_action: { kind: "submit_evidence", label: "Approve agent evidence" },
    secondary_actions: [{ kind: "view_run_passport", label: "View Run Passport" }],
    metadata: { passport_status: "missing_evidence" },
  };
}

function instructionApproval(
  agent: AgentView,
  instruction: ApprovalInstruction,
  fallbackCreatedAt: string,
): ApprovalItem {
  return {
    approval_id: `instruction:${instruction.id}`,
    agent_id: agent.key,
    agent_label: agent.label,
    connection_id: agent.connectionId,
    run_id: null,
    type: "instruction",
    title: `Instruction queued: ${instruction.instruction}`,
    description: "This instruction remains queued until the connected agent pulls its inbox.",
    created_at: timestamp(instruction.created_at, fallbackCreatedAt),
    priority: "low",
    status: "queued",
    primary_action: { kind: "view_instruction", label: "View instruction" },
    secondary_actions: [{ kind: "copy_inbox_command", label: "Copy inbox command" }],
    metadata: {
      instruction_id: instruction.id,
      instruction_text: instruction.instruction,
    },
  };
}

function compareApprovals(a: ApprovalItem, b: ApprovalItem): number {
  const priority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (priority !== 0) return priority;

  const statusRank = (status: string) =>
    status === "blocked_or_failed"
      ? 0
      : status === "awaiting_review"
        ? 1
        : status === "missing_evidence"
          ? 2
          : status === "needs_review"
            ? 3
            : 4;
  const status = statusRank(a.status) - statusRank(b.status);
  if (status !== 0) return status;

  const created = Date.parse(a.created_at) - Date.parse(b.created_at);
  if (created !== 0) return created;
  return a.approval_id.localeCompare(b.approval_id);
}

export function filterApprovalsForAgent(
  approvals: ApprovalItem[],
  selected: AgentKindKey | "all",
): ApprovalItem[] {
  return selected === "all" ? approvals : approvals.filter((item) => item.agent_id === selected);
}

export function buildAgentApprovalCenter(input: {
  agents: AgentView[];
  passports: RunPassport[];
  instructions: ApprovalInstruction[];
  nowMs?: number;
}): AgentApprovalCenter {
  const nowMs = input.nowMs ?? Date.now();
  const fallbackCreatedAt = new Date(nowMs).toISOString();
  const approvals: ApprovalItem[] = [];
  const passportByRunId = new Map(input.passports.map((passport) => [passport.run_id, passport]));
  const agentByConnectionId = new Map(
    input.agents
      .filter((agent) => agent.connectionId)
      .map((agent) => [agent.connectionId as string, agent]),
  );

  for (const agent of input.agents) {
    const seenRuleIds = new Set<string>();
    for (const candidate of [...agent.reviewRules, ...agent.unassignedCandidates]) {
      if (candidate.status !== "needs_review" || seenRuleIds.has(candidate.id)) continue;
      seenRuleIds.add(candidate.id);
      approvals.push(ruleApproval(agent, candidate, fallbackCreatedAt));
    }

    const currentRun = selectCurrentRun(agent.runs, {
      nowMs,
      agentConnected: agent.connected,
    });
    if (currentRun && !currentRun.latest_session_id) {
      approvals.push(missingEvidenceApproval(agent, currentRun, fallbackCreatedAt));
    }

    for (const run of agent.runs) {
      const passport = passportByRunId.get(run.id);
      if (!passport?.latest_session_id) continue;

      if (!passport.human_review.decision) {
        approvals.push(evidenceApproval(agent, run, passport, fallbackCreatedAt));
      }
      if (
        PASSPORT_ATTENTION.has(passport.passport_status) &&
        passport.human_review.decision !== "reviewed"
      ) {
        approvals.push(passportApproval(agent, run, passport, fallbackCreatedAt));
      }
    }
  }

  for (const instruction of input.instructions) {
    if (instruction.status !== "queued" || instruction.pulled_at) continue;
    const agent = agentByConnectionId.get(instruction.connection_id);
    if (!agent) continue;
    approvals.push(instructionApproval(agent, instruction, fallbackCreatedAt));
  }

  approvals.sort(compareApprovals);

  const byAgent = Object.fromEntries(AGENT_KINDS.map(({ key }) => [key, 0])) as Record<
    AgentKindKey,
    number
  >;
  const counts: ApprovalCounts = {
    total: approvals.length,
    rules: 0,
    evidence: 0,
    passports: 0,
    runs: 0,
    instructions: 0,
  };
  for (const approval of approvals) {
    byAgent[approval.agent_id] += 1;
    if (approval.type === "rule") counts.rules += 1;
    else if (approval.type === "evidence") counts.evidence += 1;
    else if (approval.type === "passport") counts.passports += 1;
    else if (approval.type === "run") counts.runs += 1;
    else counts.instructions += 1;
  }
  counts.total = approvals.length;

  return {
    approvals,
    counts,
    by_agent: byAgent,
  };
}
