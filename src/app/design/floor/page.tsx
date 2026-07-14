"use client";

/**
 * /design/floor — static ops-floor reference (mock data, no auth).
 * Exists so the WatchfloorOps visual language — every station state, both
 * watch modes, the sprites — can be reviewed on localhost without a signed-in
 * workspace. The real floor lives in the dashboard and renders only real
 * presence; this page is the design bench.
 */

import WatchfloorOps from "@/components/product/WatchfloorOps";
import type { AgentView } from "@/lib/agent-workspace-data";

// Fixed anchor, not Date.now() — server and client must render the exact same
// "confirmed Ns ago" strings or React throws a hydration mismatch.
const now = Date.parse("2026-07-12T18:00:00Z");
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

function mockAgent(partial: Partial<AgentView> & Pick<AgentView, "key" | "label">): AgentView {
  return {
    initial: partial.label[0] ?? "A",
    connectionId: `mock-${partial.key}`,
    workspaceId: "mock-workspace",
    setupCommand: "npx oathlock init",
    connected: true,
    connectionStatus: "active",
    liveness: "active",
    repoHint: "runleak",
    lastSeenAt: iso(30_000),
    runs: [],
    sessions: [],
    reviewRules: [],
    unassignedCandidates: [],
    rulesForReviewCount: 0,
    approvalCount: 0,
    pendingApprovals: 0,
    activeRulesCount: 2,
    readiness: { state: "ready", title: "Ready", detail: "Mock data — no real Run B check performed." },
    ...partial,
  } as AgentView;
}

const run = (id: string, status: string, task: string, seenMsAgo: number) => ({
  id,
  connection_id: `mock-${id}`,
  agent_kind: null,
  repo_hint: "runleak",
  task_title: task,
  status,
  current_phase: null,
  rules_loaded_count: 2,
  latest_session_id: null,
  started_at: iso(seenMsAgo + 60_000),
  last_seen_at: iso(seenMsAgo),
});

const AGENTS: AgentView[] = [
  mockAgent({
    key: "claude-code",
    label: "Claude Code",
    runs: [run("r1", "working", "Fix the dashboard drawer focus trap", 4_000)],
  }),
  mockAgent({
    key: "codex",
    label: "Codex",
    runs: [run("r2", "waiting_for_human", "Controlled-run evidence template", 20_000)],
  }),
  mockAgent({
    key: "cursor",
    label: "Cursor",
    lastSeenAt: iso(41 * 60_000),
    liveness: "stale",
    runs: [],
  }),
  mockAgent({
    key: "opencode",
    label: "OpenCode",
    connected: false,
    connectionStatus: "unavailable",
    liveness: "none",
    lastSeenAt: null,
    runs: [],
  }),
];

export default function FloorReference() {
  return (
    <div style={{ minHeight: "100vh", background: "#0a0b0d", padding: "48px 24px" }}>
      <div style={{ maxWidth: 1080, margin: "0 auto" }}>
        <div style={{ fontFamily: "var(--font-geist-mono), monospace", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase", color: "#5f6975", marginBottom: 14 }}>
          Design bench · mock data · working / waiting / asleep / offline
        </div>
        <WatchfloorOps
          agents={AGENTS}
          pendingDecisions={3}
          selectedKey="claude-code"
          onSelectAgent={() => {}}
        />
      </div>
    </div>
  );
}
