import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  DEFAULT_APPROVAL_LIMIT,
  buildAgentApprovalCenter,
  filterApprovalsForAgent,
  type ApprovalInstruction,
} from "../src/lib/agent-approval-center.ts";
import type { AgentView, WsRule, WsRun } from "../src/lib/agent-workspace-data.ts";
import { buildRunPassport, type RunPassportInput } from "../src/lib/run-passport-service.ts";

const NOW = Date.parse("2026-07-08T18:00:00.000Z");
const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

function run(overrides: Partial<WsRun> = {}): WsRun {
  return {
    id: "run-codex-1",
    connection_id: "connection-codex",
    agent_kind: "codex",
    repo_hint: "oathlock",
    task_title: "Test OathLock agent instruction inbox",
    status: "working",
    current_phase: "verification",
    rules_loaded_count: 2,
    latest_session_id: null,
    started_at: "2026-07-08T17:00:00.000Z",
    last_seen_at: "2026-07-08T17:55:00.000Z",
    ...overrides,
  };
}

function rule(overrides: Partial<WsRule> = {}): WsRule {
  return {
    id: "rule-codex-1",
    workspaceId: "workspace-codex",
    title: "Verify before final response",
    body: "Run the relevant verification before the final response.",
    ruleType: "verification",
    status: "needs_review",
    sourceReportId: "session-codex-1",
    sourceSessionName: "Codex session",
    evidenceSummary: "Verification was missing from the session.",
    confidence: "high",
    promotedAt: null,
    createdAt: "2026-07-08T16:00:00.000Z",
    ...overrides,
  };
}

function agent(
  key: AgentView["key"],
  label: string,
  overrides: Partial<AgentView> = {},
): AgentView {
  return {
    key,
    label,
    initial: label.slice(0, 2),
    connectionId: `connection-${key}`,
    workspaceId: `workspace-${key}`,
    setupCommand: `$env:OATHLOCK_AGENT_KIND="${key}"; npx oathlock init`,
    connected: true,
    liveness: "active",
    repoHint: "oathlock",
    lastSeenAt: "2026-07-08T17:55:00.000Z",
    runs: [],
    sessions: [],
    reviewRules: [],
    unassignedCandidates: [],
    rulesForReviewCount: 0,
    approvalCount: 0,
    pendingApprovals: 0,
    activeRulesCount: 0,
    readiness: {
      state: "blocked",
      title: "Run B blocked",
      detail: "No active rules are available.",
    },
    ...overrides,
  };
}

function passportInput(
  runInput: WsRun,
  overrides: Partial<RunPassportInput> = {},
): RunPassportInput {
  return {
    run: {
      ...runInput,
      connection_id: runInput.connection_id ?? "connection-codex",
      workspace_id: "workspace-codex",
      completed_at: runInput.latest_session_id ? "2026-07-08T17:56:00.000Z" : null,
    },
    session: runInput.latest_session_id
      ? {
          id: runInput.latest_session_id,
          created_at: "2026-07-08T17:56:00.000Z",
          human_approved_submission: true,
          behavior: {
            verificationPresent: true,
            testsPassed: true,
            lintPassed: true,
            buildPassed: true,
          },
        }
      : null,
    activeRules: [],
    humanReview: {
      decision: null,
      reviewed_at: null,
      note_present: false,
    },
    ...overrides,
  };
}

test("groups pending approvals by agent and filters all versus selected agent", () => {
  const codex = agent("codex", "Codex", { reviewRules: [rule()] });
  const claude = agent("claude-code", "Claude Code", {
    reviewRules: [
      rule({
        id: "rule-claude-1",
        workspaceId: "workspace-claude-code",
        sourceReportId: "session-claude-1",
      }),
    ],
  });

  const center = buildAgentApprovalCenter({
    agents: [codex, claude],
    passports: [],
    instructions: [],
    nowMs: NOW,
  });

  assert.equal(center.counts.total, 2);
  assert.equal(center.counts.rules, 2);
  assert.equal(center.by_agent.codex, 1);
  assert.equal(center.by_agent["claude-code"], 1);
  assert.equal(filterApprovalsForAgent(center.approvals, "all").length, 2);
  assert.deepEqual(
    filterApprovalsForAgent(center.approvals, "codex").map((item) => item.agent_id),
    ["codex"],
  );
});

test("returns the empty state model when no decisions are pending", () => {
  const center = buildAgentApprovalCenter({
    agents: [agent("codex", "Codex")],
    passports: [],
    instructions: [],
    nowMs: NOW,
  });

  assert.equal(center.counts.total, 0);
  assert.deepEqual(center.approvals, []);
});

test("creates rule approvals only for review drafts and recommendations", () => {
  const codex = agent("codex", "Codex", {
    reviewRules: [
      rule(),
      rule({ id: "rule-active", status: "active" }),
      rule({ id: "rule-archived", status: "retired" }),
    ],
    unassignedCandidates: [
      rule({ id: "rule-import", sourceReportId: null, sourceSessionName: "import:AGENTS.md" }),
    ],
  });

  const center = buildAgentApprovalCenter({
    agents: [codex],
    passports: [],
    instructions: [],
    nowMs: NOW,
  });

  assert.deepEqual(
    center.approvals.filter((item) => item.type === "rule").map((item) => item.metadata.rule_id).sort(),
    ["rule-codex-1", "rule-import"],
  );
  assert.ok(center.approvals.every((item) => item.primary_action.kind === "promote_rule"));
});

test("approved agent evidence without a human review creates an evidence approval", () => {
  const submittedRun = run({
    latest_session_id: "session-codex-1",
    status: "completed",
  });
  const passport = buildRunPassport(passportInput(submittedRun));

  const center = buildAgentApprovalCenter({
    agents: [agent("codex", "Codex", { runs: [submittedRun] })],
    passports: [passport],
    instructions: [],
    nowMs: NOW,
  });

  const approval = center.approvals.find((item) => item.type === "evidence");
  assert.ok(approval);
  assert.equal(approval.run_id, submittedRun.id);
  assert.match(approval.title, /^Agent evidence ready for approval:/);
  assert.match(approval.description, /Review what the agent prepared and decide what OathLock records\./);
  assert.equal(approval.primary_action.kind, "review_run_passport");
});

test("a current run without submitted evidence creates a passport approval", () => {
  const currentRun = run();
  const center = buildAgentApprovalCenter({
    agents: [agent("codex", "Codex", { runs: [currentRun] })],
    passports: [],
    instructions: [],
    nowMs: NOW,
  });

  const approval = center.approvals.find((item) => item.type === "passport");
  assert.ok(approval);
  assert.equal(approval.run_id, currentRun.id);
  assert.equal(approval.status, "missing_evidence");
  assert.equal(approval.primary_action.kind, "submit_evidence");
});

test("attention passport statuses create approvals ordered ahead of routine items", () => {
  const blockedRun = run({
    id: "run-blocked",
    latest_session_id: "session-blocked",
    status: "completed",
  });
  const needsReviewRun = run({
    id: "run-needs-review",
    latest_session_id: "session-needs-review",
    status: "completed",
  });
  const missingEvidenceRun = run({
    id: "run-missing-evidence",
    latest_session_id: "session-missing-evidence",
    status: "completed",
  });
  const blocked = buildRunPassport(
    passportInput(blockedRun, {
      session: {
        id: "session-blocked",
        created_at: "2026-07-08T17:56:00.000Z",
        human_approved_submission: true,
        behavior: { verificationPresent: true, testsPassed: false },
      },
    }),
  );
  const needsReview = buildRunPassport(
    passportInput(needsReviewRun, {
      session: {
        id: "session-needs-review",
        created_at: "2026-07-08T17:56:00.000Z",
        human_approved_submission: true,
        behavior: { verificationPresent: true, failedCommands: 1 },
      },
    }),
  );
  const missingEvidence = buildRunPassport(
    passportInput(missingEvidenceRun, {
      session: {
        id: "session-missing-evidence",
        created_at: "2026-07-08T17:56:00.000Z",
        human_approved_submission: true,
        behavior: { verificationPresent: false },
      },
    }),
  );

  const center = buildAgentApprovalCenter({
    agents: [
      agent("codex", "Codex", {
        runs: [blockedRun, needsReviewRun, missingEvidenceRun],
        reviewRules: [rule()],
      }),
    ],
    passports: [needsReview, missingEvidence, blocked],
    instructions: [],
    nowMs: NOW,
  });

  const passportStatuses = center.approvals
    .filter((item) => item.type === "passport")
    .map((item) => item.status);
  assert.deepEqual(passportStatuses, ["blocked_or_failed", "missing_evidence", "needs_review"]);
  assert.equal(center.approvals[0]?.status, "blocked_or_failed");
});

test("review-ready evidence with a recorded human review creates no approval", () => {
  const reviewedRun = run({
    id: "run-reviewed",
    latest_session_id: "session-reviewed",
    status: "completed",
  });
  const passport = buildRunPassport(
    passportInput(reviewedRun, {
      humanReview: {
        decision: "reviewed",
        reviewed_at: "2026-07-08T17:59:00.000Z",
        note_present: false,
      },
    }),
  );

  const center = buildAgentApprovalCenter({
    agents: [agent("codex", "Codex", { runs: [reviewedRun] })],
    passports: [passport],
    instructions: [],
    nowMs: NOW,
  });

  assert.deepEqual(center.approvals, []);
});

test("old completed runs do not appear unless they have a genuine pending decision", () => {
  const oldRun = run({
    id: "run-old",
    status: "completed",
    latest_session_id: null,
    started_at: "2026-06-29T12:00:00.000Z",
    last_seen_at: "2026-06-29T13:00:00.000Z",
  });

  const center = buildAgentApprovalCenter({
    agents: [agent("codex", "Codex", { runs: [oldRun] })],
    passports: [],
    instructions: [],
    nowMs: NOW,
  });

  assert.deepEqual(center.approvals, []);
});

test("only queued, unpulled instructions create low-priority approvals", () => {
  const instructions: ApprovalInstruction[] = [
    {
      id: "instruction-queued",
      connection_id: "connection-codex",
      instruction: "Pause before touching auth or billing files",
      status: "queued",
      created_at: "2026-07-08T17:45:00.000Z",
      pulled_at: null,
    },
    {
      id: "instruction-pulled",
      connection_id: "connection-codex",
      instruction: "Already pulled",
      status: "pulled",
      created_at: "2026-07-08T17:30:00.000Z",
      pulled_at: "2026-07-08T17:31:00.000Z",
    },
  ];

  const center = buildAgentApprovalCenter({
    agents: [agent("codex", "Codex")],
    passports: [],
    instructions,
    nowMs: NOW,
  });

  assert.equal(center.counts.instructions, 1);
  const approval = center.approvals[0];
  assert.equal(approval?.type, "instruction");
  assert.equal(approval?.priority, "low");
  assert.equal(approval?.primary_action.kind, "view_instruction");
  assert.ok(approval?.secondary_actions.some((action) => action.kind === "copy_inbox_command"));
});

test("Approval Center opens in a drawer, defaults to five rows, and exposes safe actions", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");
  const approvalHelper = read("src/lib/agent-approval-center.ts");

  assert.equal(DEFAULT_APPROVAL_LIMIT, 5);
  assert.match(workspace, /function ApprovalDrawer/);
  assert.match(workspace, /function ApprovalCenter/);
  assert.match(workspace, /role="dialog"/);
  assert.match(workspace, /aria-modal="true"/);
  assert.match(workspace, /Approval Center/);
  assert.match(workspace, /Decisions waiting across agents\./);
  assert.match(workspace, /Approval Center/);
  assert.match(workspace, /bg-black\/75/);
  assert.match(workspace, /max-w-\[520px\]/);
  assert.match(workspace, /event\.key === "Escape"/);
  assert.match(workspace, /overflow-y-auto/);
  assert.match(workspace, /Approval type filters/);
  assert.match(workspace, /Agent evidence/);
  assert.match(workspace, /No human decisions pending\. Current run records and audit history are preserved\./);
  assert.match(workspace, /Show all approvals/);
  assert.match(workspace, /Show fewer approvals/);
  assert.match(workspace, /PromoteRuleButton/);
  assert.match(workspace, /Delete draft/);
  assert.match(workspace + approvalHelper, /Review Run Passport/);
  assert.match(workspace, /Mark reviewed/);
  assert.match(workspace, /Needs follow-up/);
  assert.match(workspace, /Not accepted/);
  assert.match(workspace, /Copy inbox command/);
  assert.ok(
    workspace.indexOf('aria-label="Agent Activity"') < workspace.indexOf("<RunPassportDocument"),
    "Agent Activity must stay before the persistent Run Passport document",
  );
  assert.ok(!/<ApprovalSummaryCard|function ApprovalSummaryCard/.test(workspace), "Approval Center must remain drawer-only by default");
  assert.ok(!/window\.confirm\(|\bconfirm\(/.test(workspace), "Approval Center must not use native confirm");
  for (const forbidden of ["proof of correctness", "guaranteed", "remote control", "force compliance"]) {
    assert.ok(!approvalHelper.toLowerCase().includes(forbidden), `presenter must not contain ${forbidden}`);
  }
});

test("dashboard loads only owner-scoped approval metadata and preserves the server-client boundary", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const loader = read("src/lib/agent-approval-center-data.ts");

  assert.match(loader, /import "server-only"/);
  assert.match(loader, /createClient/);
  assert.match(loader, /human_approved_submission, rule_health, behavior/);
  assert.match(loader, /\.eq\("event_type", REVIEW_DECISION_EVENT_TYPE\)/);
  assert.match(loader, /\.eq\("status", "queued"\)/);
  assert.match(loader, /\.is\("pulled_at", null\)/);
  assert.match(loader, /if \(error\) return null/);
  assert.match(loader, /const passports = reviewEventsByRun \? submittedRuns\.map/);
  assert.ok(!/session_text|raw_content|token_hash|claim_url|one_time_token/.test(loader));
  assert.match(page, /loadAgentApprovalData/);
  assert.match(page, /buildAgentApprovalCenter/);
  assert.match(page, /approvalCount: approvalCenter\.by_agent\[agent\.key\]/);
  assert.match(page, /needsApproval: approvalCenter\.counts\.total/);
});

test("agent rail badges, selected-agent filtering, and run-record focus use the approval presenter", () => {
  const workspace = read("src/components/product/AgentWorkspaceClient.tsx");

  assert.match(workspace, /filterApprovalsForAgent\(approvalCenter\.approvals, selected\)/);
  assert.match(workspace, /\$\{pending\} decision\$\{pending === 1 \? "" : "s"\} waiting/);
  assert.match(workspace, /id="wf-evidence"/);
  assert.match(workspace, /scrollIntoView/);
  assert.match(workspace, /target\?\.focus/);
  assert.match(workspace, /wf-passport/);
  assert.match(workspace, /Needs follow-up/);
  assert.match(workspace, /function zoneForApproval/);
  assert.match(workspace, /router\.refresh\(\);/);
});

test("unsupported preflight and delivered-instruction inferences are not fabricated", () => {
  const approvalHelper = read("src/lib/agent-approval-center.ts");

  assert.ok(!/preflight/i.test(approvalHelper));
  assert.ok(!/delivered.*evidence|evidence.*delivered/i.test(approvalHelper));
  assert.match(approvalHelper, /instruction\.status !== "queued" \|\| instruction\.pulled_at/);
});
