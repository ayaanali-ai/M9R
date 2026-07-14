"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { RunThreadEntry } from "@/lib/run-thread";
import {
  AgentMark,
  Button,
  Meta,
  Section,
  StatusLozenge,
} from "@/components/product/WorkspaceUI";
import { TYPE_LABEL, typeTone } from "@/components/product/WirePanel";

/**
 * RunRoomThread — the Run Room for one run (UI Build Plan, Screen 1).
 * ----------------------------------------------------------------------------
 * Renders below the Run Passport on /dashboard/runs/[id]:
 *  - Collision banner (polled from /api/agent/collisions, filtered to this
 *    run) — the one amber focal point on this screen when present.
 *  - A ruled timeline of Dispatches and Responses in buildRunThread() order
 *    (server-seeded; router.refresh() re-reads after the Operator responds).
 *  - A Respond composer posting to POST /api/agent/runs/[id]/respond.
 *  - Bounded Assistance (only when run_mode !== "solo"): open help/check
 *    requests and, for a Linked Run, the "Supporting {parent}" receipt line.
 * Type labels/tones come from WirePanel verbatim — no new vocabulary here.
 */

interface CollisionView {
  runIds: [string, string];
  senders: [string, string];
  overlappingPaths: string[];
}

/** Operator-issuable Response types — finding/artifact stay agent-only. */
const OPERATOR_RESPONSE_TYPES = [
  "clarification",
  "scope_decision",
  "human_instruction",
  "acceptance",
  "dispute",
  "resolution",
] as const;

const RESPONSE_TYPE_LABEL: Record<(typeof OPERATOR_RESPONSE_TYPES)[number], string> = {
  clarification: "Clarification",
  scope_decision: "Scope decision",
  human_instruction: "Instruction",
  acceptance: "Acceptance",
  dispute: "Dispute",
  resolution: "Resolution",
};

const ASSIST_REQUEST_TYPES = new Set(["HELP_REQUESTED", "CHECK_REQUESTED"]);

const short = (id: string) => (id.length > 8 ? id.slice(0, 8) : id);

function stamp(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const date = d.toLocaleDateString(undefined, { month: "short", day: "2-digit" });
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${date} ${time}`;
}

export default function RunRoomThread({
  runId,
  thread,
  runMode,
  parentRunId,
  resultAdoptions = [],
}: {
  runId: string;
  thread: RunThreadEntry[];
  runMode: string;
  parentRunId: string | null;
  resultAdoptions?: Array<{ id: string; decision: string; rationale: string; planEffect: string; createdAt: string }>;
}) {
  const router = useRouter();
  const [collisions, setCollisions] = useState<CollisionView[]>([]);
  const [body, setBody] = useState("");
  const [type, setType] = useState<(typeof OPERATOR_RESPONSE_TYPES)[number]>("clarification");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [routingDecisionId, setRoutingDecisionId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const res = await fetch("/api/agent/collisions", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { collisions?: CollisionView[] };
        if (!cancelled && Array.isArray(data.collisions)) {
          setCollisions(data.collisions.filter((c) => c.runIds.includes(runId)));
        }
      } catch {
        /* transient — keep last known collisions */
      }
    }
    const id = setInterval(poll, 20000);
    poll();
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [runId]);

  const collision = collisions[0] ?? null;
  const latestScopeEntry = useMemo(
    () => [...thread].reverse().find((e) => e.kind === "dispatch" && e.type === "SCOPE_ANNOUNCED") ?? null,
    [thread],
  );
  const openAssistRequests = thread.filter(
    (e) => e.kind === "dispatch" && ASSIST_REQUEST_TYPES.has(e.type) && e.resolutionState === "open",
  );

  async function send() {
    const trimmed = body.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    setSent(false);
    try {
      const res = await fetch(`/api/agent/runs/${runId}/respond`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type, body: trimmed }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not record the response.");
      setBody("");
      setSent(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the response.");
    } finally {
      setSending(false);
    }
  }

  async function decideRouting(dispatchId: string, decision: "approve" | "reject") {
    if (routingDecisionId) return;
    setRoutingDecisionId(dispatchId);
    setError(null);
    try {
      const res = await fetch(`/api/assignments/routing/${dispatchId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not decide this assistance request.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decide this assistance request.");
    } finally {
      setRoutingDecisionId(null);
    }
  }

  return (
    <div className="mt-8 space-y-8">
      {collision && (
        <div
          className="flex flex-wrap items-center gap-3 border-y border-[color:var(--ol-border-subtle)] py-3"
          role="status"
        >
          <StatusLozenge tone="warn">Scope collision</StatusLozenge>
          <span className="text-[13px] text-[color:var(--ol-text-secondary)]">
            Scope overlaps {short(collision.runIds.find((id) => id !== runId) ?? collision.runIds[1])} on{" "}
            {collision.overlappingPaths.length} file{collision.overlappingPaths.length === 1 ? "" : "s"}.
          </span>
          {latestScopeEntry && (
            <a
              href={`#thread-${latestScopeEntry.id}`}
              className="ol-mono text-[11px] text-[color:var(--ol-text-muted)] hover:underline"
            >
              View announced scope ↓
            </a>
          )}
        </div>
      )}

      <Section
        title="Run Room"
        count={thread.length}
        description="Dispatches and Responses for this run, in order."
      >
        {resultAdoptions.length > 0 && (
          <div className="mb-4 border-y border-[color:var(--ol-border-subtle)] py-3">
            <p className="ol-mono text-[10px] uppercase tracking-[0.16em] text-[color:var(--ol-text-muted)]">Provider result decisions</p>
            <div className="mt-2 space-y-2">
              {resultAdoptions.map((adoption) => (
                <div key={adoption.id} className="text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">
                  <span className="font-medium text-[color:var(--ol-text-primary)]">{adoption.decision}</span>
                  <span className="text-[color:var(--ol-text-faint)]"> · {stamp(adoption.createdAt)}</span>
                  <p>{adoption.rationale}</p>
                  <p className="text-[color:var(--ol-text-muted)]">Plan effect: {adoption.planEffect}</p>
                </div>
              ))}
            </div>
          </div>
        )}
        {thread.length === 0 ? (
          <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Nothing on the record yet. Dispatches appear here as the agent announces scope, works, and records
            evidence.
          </p>
        ) : (
          <ol className="divide-y divide-[color:var(--ol-border-subtle)] border-y border-[color:var(--ol-border-subtle)]">
            {thread.map((entry) => (
              <li
                key={entry.id}
                id={`thread-${entry.id}`}
                className={`flex items-start gap-3 py-2.5 ${
                  entry.kind === "response" && entry.respondsToDispatchId ? "pl-8" : ""
                }`.trim()}
              >
                <span className="ol-mono ol-num w-[92px] shrink-0 pt-0.5 text-[11px] text-[color:var(--ol-text-faint)]">
                  {stamp(entry.createdAt)}
                </span>
                {entry.kind === "dispatch" ? (
                  <>
                    <StatusLozenge tone={typeTone(entry.type)}>{TYPE_LABEL[entry.type] ?? entry.type}</StatusLozenge>
                    <span className="min-w-0 text-[13px] leading-relaxed text-[color:var(--ol-text-primary)]">
                      {entry.text}
                    </span>
                  </>
                ) : (
                  <>
                    {entry.sender === "operator" ? (
                      <span className="ol-mono shrink-0 pt-0.5 text-[10px] uppercase tracking-[0.16em] text-[color:var(--ol-text-muted)]">
                        Operator
                      </span>
                    ) : (
                      <span className="flex shrink-0 items-center gap-1.5">
                        <AgentMark agentKey={entry.sender} size={16} />
                        <span className="ol-mono pt-0.5 text-[10px] uppercase tracking-[0.16em] text-[color:var(--ol-text-muted)]">
                          {entry.sender}
                        </span>
                      </span>
                    )}
                    <span className="min-w-0 text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">
                      {entry.text}
                    </span>
                  </>
                )}
                <span className="ol-mono ml-auto shrink-0 pt-0.5 text-[11px] text-[color:var(--ol-text-faint)]">
                  {entry.resolutionState}
                </span>
              </li>
            ))}
          </ol>
        )}

        <form
          className="mt-4 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <select
            aria-label="Response type"
            value={type}
            onChange={(e) => setType(e.target.value as (typeof OPERATOR_RESPONSE_TYPES)[number])}
            className="ol-mono rounded border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] px-2 py-1.5 text-[12px] text-[color:var(--ol-text-secondary)]"
          >
            {OPERATOR_RESPONSE_TYPES.map((t) => (
              <option key={t} value={t}>
                {RESPONSE_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Response"
            value={body}
            maxLength={400}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Respond on the record…"
            className="min-w-0 flex-1 rounded border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] px-3 py-1.5 text-[13px] text-[color:var(--ol-text-primary)] placeholder:text-[color:var(--ol-text-faint)]"
          />
          <Button type="submit" variant="secondary" disabled={sending || !body.trim()}>
            {sending ? "Recording…" : "Send"}
          </Button>
          {sent && !error && (
            <span className="ol-mono text-[11px] text-[color:var(--ol-text-faint)]">Recorded.</span>
          )}
        </form>
        {error && (
          <p role="alert" className="mt-2 text-[12px] text-[color:var(--ol-danger)]">
            {error}
          </p>
        )}
      </Section>

      {runMode !== "solo" && (
        <Section
          title="Bounded Assistance"
          count={openAssistRequests.length}
          description="Help and check requests published from this run."
        >
          {parentRunId && (
            <Meta className="mb-3">
              <span>
                Supporting{" "}
                <Link href={`/dashboard/runs/${parentRunId}`} className="hover:underline">
                  {short(parentRunId)}
                </Link>
              </span>
            </Meta>
          )}
          {openAssistRequests.length === 0 ? (
            <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
              No help or check requests from this run yet.
            </p>
          ) : (
            <ul className="divide-y divide-[color:var(--ol-border-subtle)] border-y border-[color:var(--ol-border-subtle)]">
              {openAssistRequests.map((req) => (
                <li key={`assist-${req.id}`} className="flex flex-wrap items-start gap-3 py-2.5">
                  <span className="ol-mono ol-num w-[92px] shrink-0 pt-0.5 text-[11px] text-[color:var(--ol-text-faint)]">
                    {stamp(req.createdAt)}
                  </span>
                  <span className="ol-mono shrink-0 pt-0.5 text-[10px] uppercase tracking-[0.16em] text-[color:var(--ol-text-muted)]">
                    {TYPE_LABEL[req.type] ?? req.type}
                  </span>
                  <span className="min-w-0 text-[13px] leading-relaxed text-[color:var(--ol-text-secondary)]">
                    {req.text}
                  </span>
                  <span className="ol-mono ml-auto shrink-0 pt-0.5 text-[11px] text-[color:var(--ol-text-faint)]">
                    {req.approvalState === "pending" ? "Human approval required" : req.approvalState === "approved" ? "Routed" : req.resolutionState}
                  </span>
                  {req.routingReason && (
                    <span className="ol-mono basis-full pl-[104px] text-[10px] text-[color:var(--ol-text-faint)]">
                      Routing: {req.routingReason.replaceAll("_", " ")}
                    </span>
                  )}
                  {req.approvalState === "pending" && (
                    <span className="ml-[104px] flex basis-full gap-2">
                      <Button type="button" variant="secondary" disabled={routingDecisionId === req.id} onClick={() => void decideRouting(req.id, "approve")}>
                        Approve assignment
                      </Button>
                      <Button type="button" variant="ghost" disabled={routingDecisionId === req.id} onClick={() => void decideRouting(req.id, "reject")}>
                        Reject
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}
