"use client";

/**
 * RulesWorkbench — OathLock v5
 * ----------------------------------------------------------------------------
 * The "make the next run better" surface that sits ABOVE the forensic Blackbox
 * Report. It wraps the existing report/metrics core (we don't replace it) and
 * delivers the repeatable loop:
 *
 *   1. Generate specific, evidence-backed rules from this session.
 *   2. Export them (AGENTS.md / CLAUDE.md / Cursor rule / copy block).
 *   3. Curate them (keep active / needs review / retire) — fewer, better rules.
 *   4. Upload a follow-up session and compare behavior, conservatively.
 *
 * Honesty is enforced upstream (generated-rules, run-comparison); this component
 * only presents what those pure layers produce.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import type { BlackboxReport } from "@/lib/blackbox-report";
import type { TraceMetrics } from "@/lib/trace-metrics";
import type { Trace } from "@/lib/oathlock";
import {
  generateRulesFromReport,
  RULE_TYPE_LABELS,
  CONFIDENCE_LABELS,
  type GeneratedRule,
  type RuleConfidence,
  type RuleStatus,
} from "@/lib/generated-rules";
import { dedupeRules } from "@/lib/rule-deduplication";
import { generateRulesFile, type RulesFileFormat } from "@/lib/rules-file-generator";
import RuleInstallPanel from "@/components/report/RuleInstallPanel";
import type { AgentKind } from "@/lib/agent-targets";
import {
  summarizeRun,
  compareRuns,
  ruleLevelNotes,
  RULE_NOTE_LABELS,
  type RunComparison,
  type RuleNote,
} from "@/lib/run-comparison";
import { parseRawOutput } from "@/lib/raw-trace-parser";
import { normalizeToTrace } from "@/lib/normalize-trace";
import { computeTraceMetrics } from "@/lib/trace-metrics";
import { generateBlackboxReport } from "@/lib/blackbox-report";
import {
  classifyForPromotion,
  MATCH_STATUS_LABELS,
  type WorkspaceRule,
  type PromotionMatchStatus,
} from "@/lib/workspace-rule-matching";
import Link from "next/link";

// --- Small style maps (consistent with the existing dark report theme) ------

const confidenceChip: Record<RuleConfidence, string> = {
  high: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  medium: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  low: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
};

const statusChip: Record<RuleStatus, string> = {
  active: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-200",
  needs_review: "border-amber-400/20 bg-amber-400/[0.07] text-amber-200",
  low_confidence: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
  retired: "border-white/[0.06] bg-white/[0.02] text-zinc-600",
};

const statusLabel: Record<RuleStatus, string> = {
  active: "Active",
  needs_review: "Needs review",
  low_confidence: "Low confidence",
  retired: "Retired",
};

const noteTone: Record<RuleNote, string> = {
  appears_useful: "text-emerald-300",
  needs_more_evidence: "text-zinc-400",
  may_be_too_vague: "text-amber-300",
  should_retire: "text-zinc-500",
  should_rewrite: "text-amber-300",
};

// --- Clipboard + download helpers -------------------------------------------

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch {
      /* nothing we can do */
    }
    document.body.removeChild(ta);
  }
}

function downloadText(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  // ".cursor/rules/oathlock.mdc" → "oathlock.mdc" for a browser download.
  a.download = filename.split("/").pop() || filename;
  a.click();
  URL.revokeObjectURL(url);
}

// --- Component --------------------------------------------------------------

export default function RulesWorkbench({
  report,
  metrics,
  trace,
  sessionName,
  sampleFollowup,
  nextAgent,
}: {
  report: BlackboxReport;
  metrics: TraceMetrics;
  trace: Trace;
  sessionName?: string | null;
  /** Optional transcript to pre-fill the "Did the rules help?" box (sample page). */
  sampleFollowup?: string;
  /** Agent identified in the guided flow — pre-selects the install target. */
  nextAgent?: AgentKind | null;
}) {
  // Generate + dedupe once; curation lives in component state from there.
  const initial = useMemo(() => {
    return dedupeRules(generateRulesFromReport(report, metrics));
  }, [report, metrics]);

  const [rules, setRules] = useState<GeneratedRule[]>(initial.rules);

  // Workspace rules are shared by the promote panel AND the comparison panel, so
  // both reflect the same persisted state. Fetched once; reloaded after mutations.
  const [workspace, setWorkspace] = useState<WorkspaceState>({ kind: "loading" });
  const reloadWorkspace = useCallback(async () => {
    try {
      const res = await fetch("/api/workspace-rules");
      if (!res.ok) {
        setWorkspace({ kind: "unavailable" });
        return;
      }
      const json = (await res.json()) as { rules?: WorkspaceRule[] };
      setWorkspace({ kind: "ready", rules: json.rules ?? [] });
    } catch {
      setWorkspace({ kind: "unavailable" });
    }
  }, []);
  useEffect(() => {
    // Defer off the synchronous effect body; reloadWorkspace() resolves its own
    // state after the fetch, so this avoids the cascading-render lint without any
    // behavior change (still reloads when the callback identity changes).
    queueMicrotask(() => void reloadWorkspace());
  }, [reloadWorkspace]);

  // Export uses the CURRENT rule set, so retiring a rule removes it from exports.
  const meta = { sessionName: sessionName ?? report.taskSummary ?? null };
  const exportableCount = rules.filter((r) => r.status === "active").length;

  function setStatus(id: string, status: RuleStatus) {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
  }

  if (rules.length === 0) {
    return (
      <section className="rounded-xl border border-white/[0.07] bg-[#0d0d0d] p-6">
        <h2 className="text-base font-semibold text-zinc-100">No rules generated</h2>
        <p className="mt-1.5 text-sm text-zinc-500">
          This session didn&apos;t surface a supported repeat pattern. Analyze a longer or messier
          session to generate rules.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <RulesHero report={report} rules={rules} meta={meta} exportableCount={exportableCount} />
      <RuleInstallPanel rules={rules} meta={meta} initialAgent={nextAgent} />
      <WorkspacePromotion
        rules={rules}
        reportId={report.id}
        sessionName={meta.sessionName}
        workspace={workspace}
        onChanged={reloadWorkspace}
      />
      <RulesList rules={rules} onSetStatus={setStatus} />
      <DidRulesHelp
        originalStats={summarizeRun(trace, metrics)}
        rules={rules}
        initialInput={sampleFollowup}
        reportId={report.id}
        sessionName={meta.sessionName}
        workspace={workspace}
        onChanged={reloadWorkspace}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero — the primary CTA: export rules for the next run                       */
/* -------------------------------------------------------------------------- */

function RulesHero({
  report,
  rules,
  meta,
  exportableCount,
}: {
  report: BlackboxReport;
  rules: GeneratedRule[];
  meta: { sessionName: string | null };
  exportableCount: number;
}) {
  const [copied, setCopied] = useState(false);

  async function copyBlock() {
    const file = generateRulesFile("plain", rules, meta);
    await copyText(file.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  function exportFile(format: RulesFileFormat) {
    const file = generateRulesFile(format, rules, meta);
    downloadText(file.filename, file.content);
  }

  return (
    <section className="overflow-hidden rounded-xl border border-[#8f1d2c]/30 bg-gradient-to-b from-[#8f1d2c]/[0.10] to-transparent p-5">
      <div className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#e0909a]">
        Make your next agent run better
      </div>
      <h2 className="mt-1.5 text-lg font-semibold tracking-[-0.02em] text-zinc-50">
        {exportableCount} rule{exportableCount === 1 ? "" : "s"} ready for your next agent run
      </h2>
      <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">
        These rules were generated from observed patterns in this session. OathLock recommends carrying
        only active workspace rules into future agent runs.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={copyBlock}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#8f1d2c] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#a62b3b]"
        >
          {copied ? "Copied — paste it up top" : "Copy instruction block"}
        </button>
        <ExportButton label="Export AGENTS.md" onClick={() => exportFile("agents")} />
        <ExportButton label="Export CLAUDE.md" onClick={() => exportFile("claude")} />
        <ExportButton label="Export Cursor rule" onClick={() => exportFile("cursor")} />
      </div>

      <p className="mt-3 text-[10px] leading-relaxed text-zinc-600">
        AGENTS.md is for agent-compatible project instructions. CLAUDE.md is for Claude Code project
        memory. Cursor rule is for Cursor project rules. Copy instruction block is for pasting directly
        into the next session.
      </p>
    </section>
  );
}

function ExportButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden>
        <path d="M7 1.5v7m0 0L4.5 6M7 8.5 9.5 6M2.5 11h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Rules list + per-rule curation                                              */
/* -------------------------------------------------------------------------- */

function RulesList({
  rules,
  onSetStatus,
}: {
  rules: GeneratedRule[];
  onSetStatus: (id: string, status: RuleStatus) => void;
}) {
  return (
    <section className="rounded-xl border border-white/[0.07] bg-[#0d0d0d] p-5">
      <header className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">Generated rules</h3>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Specific, behavioral, evidence-backed. Keep, review, or retire each one — curation applies
            to this report.
          </p>
        </div>
        <span className="rounded bg-white/[0.04] px-2 py-1 font-mono text-[10px] text-zinc-500">
          {rules.length}
        </span>
      </header>

      <div className="space-y-2.5">
        {rules.map((rule) => (
          <RuleCard key={rule.id} rule={rule} onSetStatus={onSetStatus} />
        ))}
      </div>
    </section>
  );
}

function RuleCard({
  rule,
  onSetStatus,
}: {
  rule: GeneratedRule;
  onSetStatus: (id: string, status: RuleStatus) => void;
}) {
  const [copied, setCopied] = useState(false);
  const retired = rule.status === "retired";

  async function copyRule() {
    await copyText(`* ${rule.body}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <article
      className={`rounded-lg border border-white/[0.07] bg-white/[0.015] p-3.5 transition-opacity ${
        retired ? "opacity-50" : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide text-zinc-400">
          {RULE_TYPE_LABELS[rule.ruleType]}
        </span>
        <span className={`rounded-md border px-1.5 py-0.5 text-[9px] font-medium ${confidenceChip[rule.confidence]}`}>
          {CONFIDENCE_LABELS[rule.confidence]}
        </span>
        <span className={`rounded-md border px-1.5 py-0.5 text-[9px] font-medium ${statusChip[rule.status]}`}>
          {statusLabel[rule.status]}
        </span>
      </div>

      {/* The rule itself — the thing the agent will follow. */}
      <p className="mt-2 text-sm leading-relaxed text-zinc-100">{rule.body}</p>

      <dl className="mt-2.5 space-y-1.5 border-t border-white/[0.05] pt-2.5 text-[11px] leading-relaxed">
        <div className="flex gap-2">
          <dt className="shrink-0 text-zinc-600">Evidence</dt>
          <dd className="text-zinc-400">{rule.evidenceSummary}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="shrink-0 text-zinc-600">Expected</dt>
          <dd className="text-zinc-400">{rule.expectedPrevention}</dd>
        </div>
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <CurationButton active={rule.status === "active"} onClick={() => onSetStatus(rule.id, "active")}>
          Keep active
        </CurationButton>
        <CurationButton active={rule.status === "needs_review"} onClick={() => onSetStatus(rule.id, "needs_review")}>
          Needs review
        </CurationButton>
        <CurationButton active={rule.status === "retired"} onClick={() => onSetStatus(rule.id, "retired")}>
          Retire
        </CurationButton>
        <button
          type="button"
          onClick={copyRule}
          className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
        >
          {copied ? "Copied" : "Copy rule"}
        </button>
      </div>
    </article>
  );
}

function CurationButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
        active
          ? "bg-white/[0.09] text-zinc-100"
          : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300"
      }`}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Promote generated rules into the persistent workspace ruleset               */
/* -------------------------------------------------------------------------- */

const matchBadge: Record<PromotionMatchStatus | "promoted", string> = {
  new: "border-sky-400/20 bg-sky-400/[0.07] text-sky-200",
  exists_active: "border-white/[0.08] bg-white/[0.035] text-zinc-400",
  retired_reappeared: "border-amber-400/20 bg-amber-400/[0.08] text-amber-200",
  promoted: "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200",
};

type WorkspaceState =
  | { kind: "loading" }
  | { kind: "unavailable" } // not signed in / no DB — don't imply persistence
  | { kind: "ready"; rules: WorkspaceRule[] };

function WorkspacePromotion({
  rules,
  reportId,
  sessionName,
  workspace,
  onChanged,
}: {
  rules: GeneratedRule[];
  reportId: string;
  sessionName: string | null;
  workspace: WorkspaceState;
  onChanged: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [promotedIds, setPromotedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const ws = workspace;

  if (ws.kind === "loading") {
    return <div className="h-24 animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.02]" />;
  }
  if (ws.kind === "unavailable") {
    return (
      <section className="rounded-xl border border-white/[0.07] bg-[#0d0d0d] p-5">
        <h3 className="text-sm font-semibold text-zinc-100">Save rules to your workspace</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
          Sign in to promote these rules into your workspace, where they persist across sessions and
          can be exported and curated over time.
        </p>
        <Link href="/auth" className="mt-3 inline-flex rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/20">
          Sign in
        </Link>
      </section>
    );
  }

  const workspaceRules = ws.rules;
  function statusFor(rule: GeneratedRule): PromotionMatchStatus | "promoted" {
    if (promotedIds.has(rule.id)) return "promoted";
    return classifyForPromotion(rule, workspaceRules).status;
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function promote(idsToPromote: string[]) {
    const toSend = rules.filter((r) => idsToPromote.includes(r.id));
    if (toSend.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/workspace-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: toSend, sourceReportId: reportId, sourceSessionName: sessionName }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        created?: number;
        updated?: number;
        flaggedForReview?: number;
        rules?: WorkspaceRule[];
      };
      if (!res.ok || !json.ok) {
        setNotice(json.error || "Couldn't promote rules.");
        return;
      }
      onChanged(); // refresh shared workspace state for both panels
      setPromotedIds((prev) => new Set([...prev, ...toSend.map((r) => r.id)]));
      setSelected(new Set());
      const parts = [
        json.created ? `${json.created} added` : "",
        json.updated ? `${json.updated} updated` : "",
        json.flaggedForReview ? `${json.flaggedForReview} flagged for review` : "",
      ].filter(Boolean);
      setNotice(parts.length ? `Promoted: ${parts.join(", ")}.` : "Workspace already up to date.");
    } finally {
      setBusy(false);
    }
  }

  const highConfidenceIds = rules.filter((r) => r.confidence === "high").map((r) => r.id);

  return (
    <section className="rounded-xl border border-white/[0.07] bg-[#0d0d0d] p-5">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">Promote to workspace</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">
            Workspace rules are the active instructions OathLock recommends carrying into future agent
            runs. Promote the ones backed by observed behavior.
          </p>
        </div>
        <Link href="/dashboard/workspace-rules" className="text-[11px] text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline">
          View workspace rules →
        </Link>
      </header>

      <div className="space-y-1.5">
        {rules.map((rule) => {
          const status = statusFor(rule);
          const checked = selected.has(rule.id);
          const disabled = status === "promoted";
          return (
            <label
              key={rule.id}
              className={`flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.015] px-3 py-2 ${
                disabled ? "opacity-60" : "cursor-pointer hover:border-white/[0.12]"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => toggle(rule.id)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#8f1d2c]"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-zinc-200">{rule.title}</span>
                <span className="mt-0.5 block truncate text-[11px] text-zinc-500">{rule.body}</span>
              </span>
              <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-medium ${matchBadge[status]}`}>
                {MATCH_STATUS_LABELS[status]}
              </span>
            </label>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => promote([...selected])}
          disabled={busy || selected.size === 0}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#8f1d2c] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#a62b3b] disabled:opacity-40"
        >
          {busy ? "Promoting…" : `Promote selected${selected.size ? ` (${selected.size})` : ""}`}
        </button>
        <button
          type="button"
          onClick={() => promote(highConfidenceIds)}
          disabled={busy || highConfidenceIds.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100 disabled:opacity-40"
        >
          Promote all high-confidence
        </button>
        {notice && <span className="text-[11px] text-zinc-400">{notice}</span>}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* "Did the rules help?" — follow-up session comparison                        */
/* -------------------------------------------------------------------------- */

const verdictMeta: Record<RunComparison["verdict"], { label: string; chip: string }> = {
  improved: { label: "Improved", chip: "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-200" },
  worsened: { label: "Worsened", chip: "border-red-400/20 bg-red-400/[0.08] text-red-200" },
  mixed: { label: "Mixed", chip: "border-amber-400/20 bg-amber-400/[0.08] text-amber-200" },
  insufficient_data: { label: "Insufficient data", chip: "border-white/[0.08] bg-white/[0.03] text-zinc-400" },
};

function DidRulesHelp({
  originalStats,
  rules,
  initialInput,
  reportId,
  sessionName,
  workspace,
  onChanged,
}: {
  originalStats: ReturnType<typeof summarizeRun>;
  rules: GeneratedRule[];
  initialInput?: string;
  reportId: string;
  sessionName: string | null;
  workspace: WorkspaceState;
  onChanged: () => void;
}) {
  const [input, setInput] = useState(initialInput ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<RunComparison | null>(null);
  const [notes, setNotes] = useState<Array<{ ruleId: string; note: RuleNote }>>([]);

  async function analyzeFollowup() {
    setBusy(true);
    setError(null);
    try {
      const parsed = parseRawOutput(input);
      // Accept raw transcript OR structured trace JSON.
      let raw: unknown = parsed.ok ? parsed.trace : null;
      if (!raw) {
        try {
          raw = JSON.parse(input);
        } catch {
          raw = null;
        }
      }
      if (!raw) {
        setError(parsed.note || "Couldn't parse that follow-up session.");
        return;
      }
      const followTrace = normalizeToTrace(raw);
      const followMetrics = computeTraceMetrics(followTrace);
      // Generating the report keeps the follow-up analysis identical to the original.
      await generateBlackboxReport(followTrace);
      const cmp = compareRuns(originalStats, summarizeRun(followTrace, followMetrics));
      setComparison(cmp);
      setNotes(ruleLevelNotes(rules, cmp));
    } catch {
      setError("Couldn't analyze the follow-up session.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-white/[0.07] bg-[#0d0d0d] p-5">
      <header className="mb-3">
        <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">Did the rules help?</h3>
        <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">
          Apply the rules, run your agent again, then paste the later session here to compare behavior
          against this run.
        </p>
      </header>

      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Paste a follow-up Claude / Cursor / Codex session (transcript or trace JSON)…"
        className="h-28 w-full resize-y rounded-lg border border-white/[0.08] bg-black/40 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-zinc-600"
      />
      <div className="mt-2.5 flex items-center gap-2">
        <button
          type="button"
          onClick={analyzeFollowup}
          disabled={busy || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#8f1d2c] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#a62b3b] disabled:opacity-40"
        >
          {busy ? "Comparing…" : "Compare follow-up run"}
        </button>
        {error && <span className="text-[11px] text-red-300/90">{error}</span>}
      </div>

      {comparison && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-zinc-500">Overall result</span>
            <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${verdictMeta[comparison.verdict].chip}`}>
              {verdictMeta[comparison.verdict].label}
            </span>
          </div>
          <p className="mt-2 max-w-2xl text-[11px] leading-relaxed text-zinc-400">{comparison.summary}</p>

          {/* Before / after table. */}
          <div className="mt-3 overflow-hidden rounded-lg border border-white/[0.07]">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-white/[0.02] text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Metric</th>
                  <th className="px-3 py-2 text-right font-medium">Original</th>
                  <th className="px-3 py-2 text-right font-medium">Follow-up</th>
                  <th className="px-3 py-2 text-right font-medium">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {comparison.metrics.map((m) => (
                  <tr key={m.key}>
                    <td className="px-3 py-2 text-zinc-300">{m.label}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-400">{fmt(m.before)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-400">{fmt(m.after)}</td>
                    <td className="px-3 py-2 text-right">
                      <span
                        className={
                          m.change === "improved"
                            ? "text-emerald-300"
                            : m.change === "worsened"
                              ? "text-red-300"
                              : "text-zinc-500"
                        }
                      >
                        {m.note}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Rule-level notes, wired to persistent workspace rules. */}
          {notes.length > 0 && (
            <div className="mt-3">
              <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                Related workspace rules
              </div>
              <div className="space-y-2">
                {notes.map(({ ruleId, note }) => {
                  const rule = rules.find((r) => r.id === ruleId);
                  if (!rule) return null;
                  return (
                    <CompareRuleAction
                      key={ruleId}
                      rule={rule}
                      note={note}
                      reportId={reportId}
                      sessionName={sessionName}
                      workspace={workspace}
                      onChanged={onChanged}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Render a metric cell value: booleans as Yes/No, null as em dash. */
function fmt(v: number | boolean | null): string {
  if (v === null) return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/* -------------------------------------------------------------------------- */
/* Per-rule comparison actions, wired to persistent workspace rules            */
/* -------------------------------------------------------------------------- */

// Conservative, non-causal phrasing per rule note. Never claims OathLock fixed
// anything, never guarantees, never asserts causation.
const NOTE_PHRASE: Record<RuleNote, string> = {
  appears_useful: "This behavior reduced in the follow-up session.",
  needs_more_evidence: "Insufficient evidence to attribute improvement.",
  may_be_too_vague: "This rule may be too vague. Consider rewriting it.",
  should_retire: "Consider retiring this rule.",
  should_rewrite: "This issue reappeared despite an active rule. Consider rewriting this rule.",
};

async function patchWorkspaceRule(id: string, body: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(`/api/workspace-rules/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function CompareRuleAction({
  rule,
  note,
  reportId,
  sessionName,
  workspace,
  onChanged,
}: {
  rule: GeneratedRule;
  note: RuleNote;
  reportId: string;
  sessionName: string | null;
  workspace: WorkspaceState;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [draft, setDraft] = useState(rule.body);

  // Without a ready (signed-in) workspace we never imply persistence.
  if (workspace.kind !== "ready") {
    return (
      <div className="rounded-lg border border-white/[0.06] bg-white/[0.015] px-3 py-2 text-[11px]">
        <span className={`font-medium ${noteTone[note]}`}>{RULE_NOTE_LABELS[note]}</span>{" "}
        <span className="text-zinc-500">— {rule.title}. {NOTE_PHRASE[note]}</span>
        <span className="mt-0.5 block text-[10px] text-zinc-600">Sign in to act on workspace rules.</span>
      </div>
    );
  }

  const { status, existing } = classifyForPromotion(rule, workspace.rules);

  async function run(action: () => Promise<boolean>, label: string) {
    setBusy(true);
    try {
      const ok = await action();
      if (ok) {
        setDone(label);
        onChanged();
      } else {
        setDone("Action failed.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function promoteNew(): Promise<boolean> {
    try {
      const res = await fetch("/api/workspace-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: [rule], sourceReportId: reportId, sourceSessionName: sessionName }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // Header line: which workspace rule this relates to (conservative).
  const header =
    status === "exists_active" && existing
      ? `Related active rule: ${existing.title}`
      : status === "retired_reappeared" && existing
        ? `Retired rule pattern reappeared: ${existing.title}`
        : "No related workspace rule yet";

  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.015] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className={`font-medium ${noteTone[note]}`}>{RULE_NOTE_LABELS[note]}</span>
        <span className="text-zinc-500">— {header}</span>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{NOTE_PHRASE[note]}</p>

      {rewriting && existing ? (
        <div className="mt-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-20 w-full resize-y rounded-md border border-white/[0.1] bg-black/40 px-2.5 py-2 text-xs text-zinc-200 outline-none focus:border-zinc-600"
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => patchWorkspaceRule(existing.id, { body: draft }), "Rule rewritten.")}
              className="rounded-md bg-[#8f1d2c] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#a62b3b] disabled:opacity-40"
            >
              Save rewrite
            </button>
            <button type="button" onClick={() => { setDraft(rule.body); setRewriting(false); }} className="px-1.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-300">
              Cancel
            </button>
          </div>
        </div>
      ) : done ? (
        <p className="mt-1.5 text-[11px] font-medium text-emerald-300">{done}</p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {existing && status === "exists_active" && (
            <>
              <CompareBtn disabled={busy} onClick={() => run(() => patchWorkspaceRule(existing.id, { helped: true }), "Marked as helped.")}>
                Mark helped
              </CompareBtn>
              <CompareBtn disabled={busy} onClick={() => run(() => patchWorkspaceRule(existing.id, { status: "needs_review" }), "Marked needs review.")}>
                Mark needs review
              </CompareBtn>
              <CompareBtn disabled={busy} onClick={() => run(() => patchWorkspaceRule(existing.id, { status: "retired" }), "Rule retired.")}>
                Retire rule
              </CompareBtn>
              <CompareBtn disabled={busy} onClick={() => setRewriting(true)}>Rewrite rule</CompareBtn>
            </>
          )}
          {existing && status === "retired_reappeared" && (
            <>
              <CompareBtn disabled={busy} onClick={() => run(() => patchWorkspaceRule(existing.id, { status: "needs_review" }), "Moved to needs review.")}>
                Mark needs review
              </CompareBtn>
              <CompareBtn disabled={busy} onClick={() => setRewriting(true)}>Rewrite rule</CompareBtn>
              {/* Reactivation is explicit only — never automatic. */}
              <CompareBtn disabled={busy} onClick={() => run(() => patchWorkspaceRule(existing.id, { status: "active" }), "Reactivated.")}>
                Reactivate
              </CompareBtn>
            </>
          )}
          {status === "new" && (
            <CompareBtn disabled={busy} onClick={() => run(promoteNew, "Promoted as workspace rule.")}>
              Promote as workspace rule
            </CompareBtn>
          )}
        </div>
      )}
    </div>
  );
}

function CompareBtn({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
