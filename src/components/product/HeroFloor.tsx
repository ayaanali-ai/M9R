"use client";

import WatchfloorOps from "@/components/product/WatchfloorOps";
import type { AgentView } from "@/lib/agent-workspace-data";

/**
 * HeroFloor — the homepage hero's live agent floor. Client component so
 * WatchfloorOps's onSelectAgent callback never has to cross the server→client
 * RSC boundary as a prop (Next.js forbids passing functions from a Server
 * Component into a Client Component — the whole hero lives on the client
 * instead).
 *
 * Fixed anchor timestamp (not Date.now()) so server and client render the
 * exact same "confirmed Ns ago" strings — this is illustrative sample data,
 * not live, so a stable point in time is both correct and avoids a hydration
 * mismatch.
 */

const ANCHOR = Date.parse("2026-07-12T18:00:00Z");
const at = (msAgo: number) => new Date(ANCHOR - msAgo).toISOString();

function heroAgent(key: string, label: string, run: { status: string; task: string; seenMsAgo: number } | null): AgentView {
  return {
    key,
    label,
    initial: label[0] ?? "A",
    connectionId: `hero-${key}`,
    workspaceId: "hero-workspace",
    setupCommand: "npx oathlock init",
    connected: true,
    connectionStatus: "active",
    liveness: "active",
    repoHint: "runleak",
    lastSeenAt: at(run?.seenMsAgo ?? 41 * 60_000),
    runs: run
      ? [
          {
            id: `hero-run-${key}`,
            connection_id: `hero-${key}`,
            agent_kind: null,
            repo_hint: "runleak",
            task_title: run.task,
            status: run.status,
            current_phase: null,
            rules_loaded_count: 2,
            latest_session_id: null,
            started_at: at(run.seenMsAgo + 60_000),
            last_seen_at: at(run.seenMsAgo),
          },
        ]
      : [],
    sessions: [],
    reviewRules: [],
    unassignedCandidates: [],
    rulesForReviewCount: 0,
    approvalCount: 0,
    pendingApprovals: 0,
    activeRulesCount: 2,
    readiness: { state: "ready", title: "Ready", detail: "Illustrative sample — no real Run B check performed." },
  } as AgentView;
}

const HERO_AGENTS: AgentView[] = [
  heroAgent("claude-code", "Claude Code", { status: "working", task: "Fixing the dashboard drawer focus trap", seenMsAgo: 4_000 }),
  heroAgent("codex", "Codex", { status: "waiting_for_human", task: "Controlled-run evidence template ready", seenMsAgo: 2 * 60_000 }),
  heroAgent("cursor", "Cursor", null),
  heroAgent("opencode", "OpenCode", { status: "working", task: "Verifying live extraction on lint output", seenMsAgo: 11_000 }),
];

/**
 * The live agent floor — the hero's thesis object, and the SAME WatchfloorOps
 * component the real dashboard renders (not a lookalike copy). Illustrative
 * sample data, same honesty rule as the rest of the hero: a public page has no
 * signed-in workspace to read real presence from, so it never claims to.
 */
export default function HeroFloor() {
  return (
    <div className="lp-hero-floor animate-fade-in">
      <WatchfloorOps agents={HERO_AGENTS} pendingDecisions={3} selectedKey="claude-code" onSelectAgent={() => {}} />

      <div className="lp-floor-outcome">
        <div className="lp-con-rule">
          <div className="lp-crt">
            Active rule <b>Loaded</b>
          </div>
          <p>After a command fails twice, don&apos;t rerun it unless the inputs changed.</p>
          <div className="lp-crm">evidence · 3 retries observed · promoted from RUN-A77F3</div>
        </div>

        <div className="lp-floor-seal">
          <div className="lp-estamp">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/oathlock-logo-transparent.png" alt="OathLock" className="lp-estamp-logo" />
            <span className="lp-estamp-tag">SEALED</span>
          </div>
          <div className="lp-estamp-meta">
            <div className="lp-em1">sha256 · a77f3e·9c21·b4d0</div>
            <div className="lp-em2">2 active rules loaded</div>
          </div>
        </div>
      </div>
    </div>
  );
}
