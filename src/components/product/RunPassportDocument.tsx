"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { RunDisplayStateView } from "@/lib/agent-workspace-data";
import type { RunPassport } from "@/lib/run-passport-service";

/**
 * RunPassportDocument — the Review Record as a document, not a card.
 * ----------------------------------------------------------------------------
 * The one artifact on the Watchfloor that reads like a record: custody header,
 * state stamp, ruled rows, and a human-decision block. `panel` renders in the
 * Watchfloor right column; `page` renders the full record at
 * /dashboard/runs/[id]. Copy describes a reviewed record — a review aid, never
 * an automatic verdict.
 */

export type PassportDecision = Exclude<RunPassport["human_review"]["decision"], null>;

const STATE_COPY: Record<string, string> = {
  "Passport incomplete": "Passport incomplete. Agent evidence has not been approved yet.",
  Active: "Active. The current controlled run is within its freshness window.",
  "Waiting for agent evidence": "Waiting for agent evidence. Ask the agent to prepare a redacted evidence summary.",
  "Evidence ready": "Evidence ready. Human approval is still required before review.",
  "Review needed": "Review needed. Approved agent evidence is ready for a human decision.",
  Reviewed: "Reviewed. This run is part of the review record.",
  "Needs follow-up": "Needs follow-up. Ask the agent for clearer evidence or start a follow-up run.",
  "Not accepted": "Not accepted. Audit history preserved.",
  Stale: "Stale. This run is outside the current-run freshness window.",
  Revoked: "Revoked. Historical evidence and review decisions remain preserved.",
};

function shortId(id: string) {
  return (id.length > 8 ? id.slice(0, 8) : id).toUpperCase();
}

export default function RunPassportDocument({
  runId,
  taskTitle,
  agentLabel,
  passport,
  displayState,
  rulesLoadedFallback,
  variant,
  highlighted = false,
  detailHref,
  onOpenEvidence,
}: {
  runId: string | null;
  taskTitle: string | null;
  agentLabel: string;
  passport: RunPassport | null;
  /** Shared Agent Workspace run state; no local status remapping. */
  displayState?: RunDisplayStateView | null;
  rulesLoadedFallback: number;
  variant: "panel" | "page";
  highlighted?: boolean;
  detailHref?: string;
  onOpenEvidence?: () => void;
}) {
  const router = useRouter();
  const [busyDecision, setBusyDecision] = useState<PassportDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justStamped, setJustStamped] = useState(false);
  const state = displayState ?? { label: "Passport incomplete", tone: "neutral" as const };
  const contractPreview = passport?.evidence.contract_preview ?? null;
  const verificationProvenance = passport?.evidence.verification_provenance ?? [];
  const verificationSignals = passport
    ? [
        ...passport.evidence.verification.tests,
        ...passport.evidence.verification.lint,
        ...passport.evidence.verification.build,
        ...passport.evidence.verification.failed_commands,
        ...(contractPreview && contractPreview.commandTiedChecks > 0
          ? [`${contractPreview.commandTiedChecks} command-tied check${contractPreview.commandTiedChecks === 1 ? "" : "s"} recorded`]
          : []),
      ]
    : [];
  const changedFiles = passport?.evidence.changed_files ?? [];
  const approvedRecord = passport?.evidence.record;
  const canRecordReview = Boolean(runId && passport?.latest_session_id);

  async function saveDecision(decision: PassportDecision) {
    if (!runId || !passport?.latest_session_id || busyDecision) return;
    setBusyDecision(decision);
    setError(null);
    try {
      const res = await fetch(`/api/agent/runs/${runId}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, note: "" }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not save review decision.");
      setJustStamped(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save review decision.");
    } finally {
      setBusyDecision(null);
    }
  }

  return (
    <article
      id="wf-passport"
      tabIndex={-1}
      aria-label="Run Passport"
      className={`wf-passport wf-passport--${variant} ${highlighted ? "wf-passport--focus" : ""}`.trim()}
      data-state={state.tone}
    >
      <header className="wf-passport-head">
        <div className="min-w-0">
          {variant === "page" && <div className="wf-passport-kicker">Review Record</div>}
          <h2 className="wf-passport-title">Run Passport</h2>
        </div>
        <div className={`wf-stamp wf-stamp--${state.tone} ${justStamped ? "wf-stamp--in" : ""}`.trim()}>
          {state.label}
        </div>
      </header>

      {!runId ? (
        <div className="wf-passport-body">
          <p className="wf-passport-empty">
            No run selected. Start a controlled run and the record forms here as the agent works.
          </p>
        </div>
      ) : (
        <>
          <div className="wf-passport-custody ol-mono">
            RUN-{shortId(runId)} · {agentLabel.toLowerCase()} · sworn-record.v1
          </div>

          <div className="wf-passport-body">
            <PassportRow label="Task" value={taskTitle || passport?.task || "Untitled run"} />
            <PassportRow label="Agent Identity" value={agentLabel} />
            <PassportRow
              label="Rules loaded"
              value={`${passport?.rules.active_rule_count ?? rulesLoadedFallback} active`}
            />
            <PassportRow
              label="Agent Evidence"
              value={passport?.latest_session_id ? "Approved agent evidence recorded" : "No approved agent evidence recorded yet"}
              tone={passport?.latest_session_id ? "ok" : "pending"}
              action={!passport?.latest_session_id && onOpenEvidence ? { label: "Open Agent Evidence", onClick: onOpenEvidence } : undefined}
            />
            <PassportRow
              label="Verification"
              value={
                verificationSignals.length > 0
                  ? variant === "page"
                    ? verificationSignals.join(" · ")
                    : `${verificationSignals.length} signal${verificationSignals.length === 1 ? "" : "s"} recorded`
                  : "No verification signals recorded"
              }
              tone={verificationSignals.length > 0 ? "ok" : "pending"}
            />
            {variant === "page" && (
              <PassportRow
                label="Executed verification"
                value={
                  verificationProvenance.length > 0
                    ? verificationProvenance
                        .map((entry) => `${entry.command} — ${entry.result}`)
                        .join(" · ")
                    : "No command-tied verification recorded"
                }
                tone={verificationProvenance.length > 0 ? "ok" : "pending"}
              />
            )}
            <PassportRow
              label="Changed files"
              value={
                changedFiles.length > 0
                  ? variant === "page"
                    ? changedFiles.join(", ")
                    : `${changedFiles.length} listed`
                  : `${passport?.behavior.changed_files ?? "unknown"} changed`
              }
            />
            {variant === "page" && (
              <>
                <PassportRecordRow label="What changed" section={approvedRecord?.what_changed} />
                <PassportRecordRow label="Why" section={approvedRecord?.why} />
                <PassportRecordRow label="Scope deviations" section={approvedRecord?.scope_deviations} />
                <PassportRecordRow label="Limitations" section={approvedRecord?.limitations} />
              </>
            )}
            {variant === "page" && passport?.result_links && (
              <PassportRow
                label="Result links"
                value={[
                  passport.result_links.commit ? `commit ${passport.result_links.commit.slice(0, 8)}` : null,
                  passport.result_links.branch ? `branch ${passport.result_links.branch}` : null,
                  passport.result_links.pullRequestUrl ? "pull request" : null,
                  passport.result_links.ciUrl ? "CI run" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            )}
            {contractPreview && (
              <PassportRow
                label="Evidence Contract"
                value={[
                  `${contractPreview.changedFileCount} changed file${contractPreview.changedFileCount === 1 ? "" : "s"}`,
                  `${contractPreview.commandTiedChecks} command-tied check${contractPreview.commandTiedChecks === 1 ? "" : "s"}`,
                  `${contractPreview.limitationsStated} stated limitation${contractPreview.limitationsStated === 1 ? "" : "s"}`,
                  ...(contractPreview.scopeChangesDeclared > 0
                    ? [`${contractPreview.scopeChangesDeclared} scope change${contractPreview.scopeChangesDeclared === 1 ? "" : "s"} declared`]
                    : []),
                  ...(contractPreview.sensitiveAreasDeclared > 0
                    ? [`${contractPreview.sensitiveAreasDeclared} sensitive area${contractPreview.sensitiveAreasDeclared === 1 ? "" : "s"} flagged`]
                    : []),
                ].join(" · ")}
                tone="ok"
              />
            )}
            <PassportRow
              label="Human Review"
              value={
                passport?.human_review.decision
                  ? state.label
                  : "Human approval required before this becomes part of the review record"
              }
              tone={passport?.human_review.decision === "reviewed" ? "ok" : passport?.human_review.decision ? "warn" : "pending"}
            />
          </div>

          <p className="wf-passport-summary">{STATE_COPY[state.label]}</p>
          {variant === "page" &&
            [...new Set([passport?.summary, passport?.review.next_step])]
              .filter((line): line is string => Boolean(line) && line !== STATE_COPY[state.label])
              .map((line) => (
                <p key={line} className="wf-passport-summary wf-passport-summary--detail">{line}</p>
              ))}

          {canRecordReview && (
            <div className="wf-passport-decision" id="wf-review" tabIndex={-1} aria-label="Human Decision">
              <div className="wf-passport-kicker">Human Decision</div>
              <div className="wf-decision-actions">
                <button
                  type="button"
                  className="wf-decision wf-decision--ok"
                  onClick={() => void saveDecision("reviewed")}
                  disabled={Boolean(busyDecision)}
                >
                  {busyDecision === "reviewed" ? "Recording…" : "Mark reviewed"}
                </button>
                <button
                  type="button"
                  className="wf-decision wf-decision--warn"
                  onClick={() => void saveDecision("needs_follow_up")}
                  disabled={Boolean(busyDecision)}
                >
                  {busyDecision === "needs_follow_up" ? "Recording…" : "Needs follow-up"}
                </button>
                <button
                  type="button"
                  className="wf-decision wf-decision--danger"
                  onClick={() => void saveDecision("not_accepted")}
                  disabled={Boolean(busyDecision)}
                >
                  {busyDecision === "not_accepted" ? "Recording…" : "Not accepted"}
                </button>
              </div>
              {error && <p role="alert" className="mt-2 text-[12px] text-[color:var(--ol-danger)]">{error}</p>}
            </div>
          )}

          <div className="bs-titleblock" aria-label="Record title block">
            <div>
              <span className="bs-micro">Record</span>
              <b>SWORN-RECORD.V1</b>
            </div>
            <div>
              <span className="bs-micro">Sheet</span>
              <b>1 / 1</b>
            </div>
            <div>
              <span className="bs-micro">Rev</span>
              <b>{passport?.human_review.decision ? "A" : "—"}</b>
            </div>
          </div>

          <footer className="wf-passport-foot">
            <span className="ol-mono">Audit history preserved.</span>
            {detailHref && variant === "panel" && (
              <Link href={detailHref} className="wf-passport-open">
                Open full record →
              </Link>
            )}
          </footer>
        </>
      )}
    </article>
  );
}

function PassportRecordRow({
  label,
  section,
}: {
  label: string;
  section?: { recorded: boolean; items: string[] };
}) {
  const value = !section?.recorded
    ? "Not recorded"
    : section.items.length > 0
      ? section.items.join(" · ")
      : "None identified";
  return <PassportRow label={label} value={value} tone={section?.recorded ? undefined : "pending"} />;
}

function PassportRow({
  label,
  value,
  tone,
  action,
}: {
  label: string;
  value: string;
  tone?: "ok" | "warn" | "pending";
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="wf-passport-row">
      <div className="wf-passport-row-label">{label}</div>
      <div className={`wf-passport-row-value ${tone ? `wf-passport-row-value--${tone}` : ""}`.trim()}>
        {value}
        {action && (
          <button type="button" onClick={action.onClick} className="wf-passport-row-action">
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}
