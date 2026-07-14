"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Surface, Meta } from "@/components/product/WorkspaceUI";
import type { FindingEvidenceLevel } from "@/lib/finding";

/**
 * FindingsReviewList — the "Needs review" queue on /dashboard/findings.
 * ----------------------------------------------------------------------------
 * Inline review decisions, no confirm() (DESIGN.md forbids it): same
 * busy-state + brief "Saved" flash pattern as RunPassportDocument's
 * `busyDecision` review buttons. A decision posts to
 * POST /api/agent/findings/[id]/review with { decision, workspace_id }, then
 * router.refresh() lets the server page re-partition the sections.
 */

export interface ReviewableFinding {
  id: string;
  workspaceId: string;
  originatingRunId: string;
  originatingSender: string;
  title: string;
  applicableEnvironment: string;
  evidenceLevel: FindingEvidenceLevel;
  suggestedResponse: string;
  knownLimitations: string[];
  createdAt: string;
}

type Decision = "available" | "retired";

const EVIDENCE_LABEL: Record<FindingEvidenceLevel, string> = {
  inferred: "inferred",
  correlated: "correlated",
  command_tied: "command-tied",
};

const short = (id: string) => (id.length > 8 ? id.slice(0, 8) : id);
const truncate = (s: string, max = 140) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

export default function FindingsReviewList({ findings }: { findings: ReviewableFinding[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<{ id: string; decision: Decision } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveDecision(finding: ReviewableFinding, decision: Decision) {
    if (busy) return;
    setBusy({ id: finding.id, decision });
    setError(null);
    try {
      const res = await fetch(`/api/agent/findings/${finding.id}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, workspace_id: finding.workspaceId }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not record the review decision.");
      setSavedId(finding.id);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the review decision.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      {findings.map((f) => {
        const rowBusy = busy?.id === f.id ? busy.decision : null;
        return (
          <Surface key={f.id} variant="row" className="p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm text-[color:var(--ol-text-primary)]">{f.title}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] text-[color:var(--ol-text-secondary)]">
                  <span>{f.applicableEnvironment}</span>
                  {/* Evidence level is a classification, not a state — quiet mono tag, never a lozenge. */}
                  <span className="ol-mono text-[color:var(--ol-text-muted)]" style={{ fontSize: "var(--ol-text-2xs)" }}>
                    {EVIDENCE_LABEL[f.evidenceLevel]}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {savedId === f.id ? (
                  <span className="ol-mono text-[11px] text-[color:var(--ol-ok)]">Saved</span>
                ) : (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void saveDecision(f, "available")}
                      disabled={Boolean(rowBusy)}
                    >
                      {rowBusy === "available" ? "Recording…" : "Mark available"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void saveDecision(f, "retired")}
                      disabled={Boolean(rowBusy)}
                    >
                      {rowBusy === "retired" ? "Recording…" : "Retire"}
                    </Button>
                  </>
                )}
              </div>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[color:var(--ol-text-secondary)]">
              {truncate(f.suggestedResponse)}
            </p>
            {f.knownLimitations.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 text-[11px] text-[color:var(--ol-text-muted)]">
                {f.knownLimitations.map((l) => (
                  <li key={l}>· {l}</li>
                ))}
              </ul>
            )}
            <Meta className="mt-2">
              <span>{f.originatingSender}</span>
              <Link href={`/dashboard/runs/${f.originatingRunId}`} className="hover:text-[color:var(--ol-text-secondary)]">
                run {short(f.originatingRunId)}
              </Link>
            </Meta>
          </Surface>
        );
      })}
      {error && (
        <p role="alert" className="text-[12px] text-[color:var(--ol-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
