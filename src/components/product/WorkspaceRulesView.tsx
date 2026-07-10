"use client";

/**
 * WorkspaceRulesView — OathLock v5.1
 * ----------------------------------------------------------------------------
 * The persistent workspace ruleset: the active instructions OathLock recommends
 * carrying into future AI coding-agent runs. Lists promoted rules grouped by
 * status, supports curation (keep/needs-review/retire/edit/copy), and exports
 * the ACTIVE set (only) by default — with an opt-in to include needs-review.
 *
 * Resilient by design: if the migration isn't applied or the user isn't signed
 * in, it shows a clear message instead of erroring.
 */

import { useEffect, useState } from "react";
import ProductConfirmDialog from "@/components/product/ProductConfirmDialog";
import RuleDraftTools from "@/components/product/RuleDraftTools";
import type { WorkspaceRule } from "@/lib/workspace-rule-matching";
import {
  RULE_TYPE_LABELS,
  CONFIDENCE_LABELS,
  type RuleStatus,
  type RuleConfidence,
} from "@/lib/generated-rules";
import type { RulesFileFormat } from "@/lib/rules-file-generator";

// Badge tones come from the shared lozenge system so a status reads the same
// tone here, in the Agent Workspace, and on the Evidence page.
const statusChip: Record<RuleStatus, string> = {
  active: "ol-lozenge--ok",
  needs_review: "ol-lozenge--warn",
  low_confidence: "ol-lozenge--muted",
  retired: "ol-lozenge--muted",
};
const confidenceChip: Record<RuleConfidence, string> = {
  high: "ol-lozenge--ok",
  medium: "ol-lozenge--info",
  low: "ol-lozenge--muted",
};

const SECTIONS: Array<{ status: RuleStatus; title: string; blurb: string }> = [
  { status: "active", title: "Active rules", blurb: "Returned to agents and included in exports." },
  { status: "needs_review", title: "Needs review", blurb: "Conflicting, reappeared, or unverified — decide before relying on them." },
  { status: "low_confidence", title: "Low confidence", blurb: "Generated from weak evidence. Not exported until promoted." },
  { status: "retired", title: "Archived", blurb: "Preserved for history but excluded from exports." },
];

const DELETE_DRAFT_CONFIRM = "Delete this draft? The draft will be removed.";
const DELETE_ARCHIVED_CONFIRM = "Delete this archived rule? The archived rule will be removed from product views. Its audit history remains stored.";
const ARCHIVE_RULE_CONFIRM = "Archive this active rule? It will stop being returned to agents.";
const RESTORE_RULE_CONFIRM = "Restore this archived rule? It returns to review and must be promoted again before agents can load it.";

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "ready"; rules: WorkspaceRule[] };

type PendingLifecycleAction = {
  kind: "delete" | "delete_archived" | "archive" | "restore";
  id: string;
  title: string;
} | null;

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* ignore */
  }
}
function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.split("/").pop() || filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function WorkspaceRulesView() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [includeReview, setIncludeReview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingLifecycleAction>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [showDraftTools, setShowDraftTools] = useState(false);

  async function load() {
    try {
      const res = await fetch("/api/workspace-rules");
      if (res.status === 401) {
        setState({ kind: "unavailable", message: "Sign in to view your workspace rules." });
        return;
      }
      if (!res.ok) {
        setState({ kind: "unavailable", message: "Workspace rules are unavailable. Run the v5.1 migration to enable them." });
        return;
      }
      const json = (await res.json()) as { rules?: WorkspaceRule[] };
      setState({ kind: "ready", rules: json.rules ?? [] });
    } catch {
      setState({ kind: "unavailable", message: "Couldn't load workspace rules." });
    }
  }

  useEffect(() => {
    // Defer off the synchronous effect body; load() resolves its own state after
    // the initial fetch, so this avoids the cascading-render lint without any
    // behavior change (still a single load on mount).
    queueMicrotask(() => void load());
  }, []);

  async function mutate(path: string, init: RequestInit): Promise<boolean> {
    const res = await fetch(path, init);
    if (res.ok) {
      await load();
      return true;
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    setExportNote(json.error || "Rule action failed.");
    return false;
  }

  async function patch(id: string, body: Record<string, unknown>) {
    return mutate(`/api/workspace-rules/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function promote(id: string) {
    return mutate("/api/agent/rules/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rule_id: id }),
    });
  }

  async function deleteDraft(id: string) {
    return mutate(`/api/workspace-rules/${id}`, { method: "DELETE" });
  }

  async function archive(id: string) {
    return mutate(`/api/workspace-rules/${id}/archive`, { method: "POST" });
  }

  async function restore(id: string) {
    return mutate(`/api/workspace-rules/${id}/restore`, { method: "POST" });
  }

  async function confirmLifecycleAction() {
    if (!pendingAction || actionBusy) return;
    setActionBusy(true);
    const completed = pendingAction.kind === "delete" || pendingAction.kind === "delete_archived"
      ? await deleteDraft(pendingAction.id)
      : pendingAction.kind === "archive"
        ? await archive(pendingAction.id)
        : await restore(pendingAction.id);
    setActionBusy(false);
    if (completed) setPendingAction(null);
  }

  async function exportRules(format: RulesFileFormat, copy = false) {
    setExporting(true);
    setExportNote(null);
    try {
      const res = await fetch("/api/workspace-rules/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, includeNeedsReview: includeReview }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; filename?: string; content?: string; error?: string };
      if (!res.ok || !json.ok || !json.content) {
        setExportNote(json.error || "Export failed.");
        return;
      }
      if (copy) {
        await copyText(json.content);
        setExportNote("Copied active workspace rules to clipboard.");
      } else {
        downloadText(json.filename || "oathlock-rules.txt", json.content);
        setExportNote(`Exported ${json.filename}.`);
      }
    } finally {
      setExporting(false);
    }
  }

  if (state.kind === "loading") {
    return <div className="ol-panel h-40 animate-pulse" />;
  }
  if (state.kind === "unavailable") {
    return (
      <div className="ol-panel p-6">
        <h2 className="text-base font-semibold text-[color:var(--ol-text-primary)]">Workspace rules</h2>
        <p className="mt-1.5 text-[13px] text-[color:var(--ol-text-muted)]">{state.message}</p>
      </div>
    );
  }

  const rules = state.rules;
  const activeCount = rules.filter((r) => r.status === "active").length;

  return (
    <div className="space-y-4">
      {/* Header + export bar. */}
      <section className="ol-panel p-5">
        <h2 className="text-base font-semibold tracking-[-0.01em] text-[color:var(--ol-text-primary)]">Workspace Rules</h2>
        <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
          OathLock recommends carrying only active workspace rules into future agent runs. Retired
          rules are preserved for history but excluded from exports.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] text-zinc-500">Export {activeCount} active rule{activeCount === 1 ? "" : "s"}:</span>
          <ExportBtn label="AGENTS.md" onClick={() => exportRules("agents")} disabled={exporting} />
          <ExportBtn label="CLAUDE.md" onClick={() => exportRules("claude")} disabled={exporting} />
          <ExportBtn label="Cursor rule" onClick={() => exportRules("cursor")} disabled={exporting} />
          <ExportBtn label="Copy block" onClick={() => exportRules("plain", true)} disabled={exporting} />
          <label className="ml-1 inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
            <input
              type="checkbox"
              checked={includeReview}
              onChange={(e) => setIncludeReview(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#8f1d2c]"
            />
            Include needs-review rules
          </label>
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-zinc-600">
          AGENTS.md: agent-compatible project instructions. CLAUDE.md: Claude Code project memory.
          Cursor rule: Cursor project rules. Copy block: paste directly into the next session.
        </p>
        {exportNote && <p className="mt-2 text-[11px] text-zinc-400">{exportNote}</p>}

        <div className="mt-4 border-t border-[color:var(--ol-border-subtle)] pt-3">
          <button
            type="button"
            onClick={() => setShowDraftTools((v) => !v)}
            aria-expanded={showDraftTools}
            className="text-[12px] font-medium text-[color:var(--ol-accent-text)] hover:underline"
          >
            {showDraftTools ? "Close rule authoring" : "New / import rules"}
          </button>
          {showDraftTools && (
            <div className="mt-3">
              <RuleDraftTools onChanged={() => void load()} />
            </div>
          )}
        </div>
      </section>

      {rules.length === 0 && (
        <div className="ol-empty">
          <p className="text-[13px] text-[color:var(--ol-text-secondary)]">No workspace rules yet</p>
          <p className="mx-auto mt-1 max-w-sm text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
            Rules are earned from evidence. Connect an agent and its sealed runs will surface rule
            candidates you can approve into this registry.
          </p>
          <code className="ol-mono mx-auto mt-3 block w-fit rounded border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] px-3 py-1.5 text-[12px] text-[color:var(--ol-text-secondary)]">
            npx oathlock init
          </code>
        </div>
      )}

      {SECTIONS.map(({ status, title, blurb }) => {
        const group = rules.filter((r) => r.status === status);
        if (group.length === 0) return null;
        return (
          <section key={status} className="ol-panel p-5">
            <header className="mb-3 flex items-center gap-2">
              <h3 className="text-[13px] font-semibold text-[color:var(--ol-text-primary)]">{title}</h3>
              <span className="ol-mono rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-[color:var(--ol-text-muted)]">{group.length}</span>
              <span className="text-[11px] text-[color:var(--ol-text-muted)]">— {blurb}</span>
            </header>
            <div className="space-y-2.5">
              {group.map((rule) => (
                <RuleCard
                  key={rule.id}
                  rule={rule}
                  onPatch={patch}
                  onPromote={promote}
                  onDeleteDraft={(id, title) => setPendingAction({ kind: "delete", id, title })}
                  onDeleteArchived={(id, title) => setPendingAction({ kind: "delete_archived", id, title })}
                  onArchive={(id, title) => setPendingAction({ kind: "archive", id, title })}
                  onRestore={(id, title) => setPendingAction({ kind: "restore", id, title })}
                />
              ))}
            </div>
          </section>
          );
      })}
      <ProductConfirmDialog
        open={pendingAction !== null}
        title={pendingAction?.title ?? "Confirm rule action"}
        description={
          pendingAction?.kind === "delete"
            ? DELETE_DRAFT_CONFIRM
            : pendingAction?.kind === "delete_archived"
              ? DELETE_ARCHIVED_CONFIRM
            : pendingAction?.kind === "archive"
              ? ARCHIVE_RULE_CONFIRM
              : RESTORE_RULE_CONFIRM
        }
        confirmLabel={
          pendingAction?.kind === "delete"
            ? "Delete draft"
            : pendingAction?.kind === "delete_archived"
              ? "Delete archived rule"
            : pendingAction?.kind === "archive"
              ? "Archive rule"
              : "Restore to review"
        }
        tone={pendingAction?.kind === "delete" || pendingAction?.kind === "delete_archived" ? "danger" : "secondary"}
        busy={actionBusy}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => void confirmLifecycleAction()}
      />
    </div>
  );
}

function ExportBtn({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100 disabled:opacity-40"
    >
      {label}
    </button>
  );
}

function RuleCard({
  rule,
  onPatch,
  onPromote,
  onDeleteDraft,
  onDeleteArchived,
  onArchive,
  onRestore,
}: {
  rule: WorkspaceRule;
  onPatch: (id: string, body: Record<string, unknown>) => Promise<boolean>;
  onPromote: (id: string) => Promise<boolean>;
  onDeleteDraft: (id: string, title: string) => void;
  onDeleteArchived: (id: string, title: string) => void;
  onArchive: (id: string, title: string) => void;
  onRestore: (id: string, title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(rule.title);
  const [draft, setDraft] = useState(rule.body);
  const [copied, setCopied] = useState(false);

  const reappeared = rule.status === "needs_review" && (rule.notes ?? "").includes("reappeared");

  async function copy() {
    await copyText(`* ${rule.body}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  return (
    <article className="rounded-lg border border-white/[0.07] bg-white/[0.015] p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide text-zinc-400">
          {RULE_TYPE_LABELS[rule.ruleType]}
        </span>
        <span className={`ol-lozenge ${confidenceChip[rule.confidence]}`}>
          {CONFIDENCE_LABELS[rule.confidence]}
        </span>
        <span className={`ol-lozenge ${statusChip[rule.status]}`}>
          {rule.status.replace("_", " ")}
        </span>
        {rule.timesSeen > 1 && (
          <span className="text-[9px] text-zinc-600">seen {rule.timesSeen}×</span>
        )}
      </div>

      {reappeared && (
        <p className="mt-2 rounded-md border border-amber-400/15 bg-amber-400/[0.05] px-2 py-1 text-[10px] text-amber-200/90">
          A retired rule pattern appeared again. Review whether it should remain retired.
        </p>
      )}

      {editing ? (
        <div className="mt-2 space-y-2">
          <input
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            className="w-full rounded-md border border-white/[0.1] bg-black/40 px-2.5 py-2 text-xs font-medium text-zinc-200 outline-none focus:border-zinc-600"
          />
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-20 w-full resize-y rounded-md border border-white/[0.1] bg-black/40 px-2.5 py-2 text-xs text-zinc-200 outline-none focus:border-zinc-600"
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                const ok = await onPatch(rule.id, { title: draftTitle, body: draft });
                if (ok) setEditing(false);
              }}
              className="rounded-md bg-[#8f1d2c] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#a62b3b]"
            >
              Save
            </button>
            <button type="button" onClick={() => { setDraftTitle(rule.title); setDraft(rule.body); setEditing(false); }} className="px-1.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-300">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <h4 className="mt-2 text-sm font-semibold text-zinc-100">{rule.title}</h4>
          <p className="mt-1 text-sm leading-relaxed text-zinc-100">{rule.body}</p>
        </>
      )}

      <dl className="mt-2.5 space-y-1.5 border-t border-white/[0.05] pt-2.5 text-[11px] leading-relaxed">
        {rule.evidenceSummary && (
          <Row label="Evidence">{rule.evidenceSummary}</Row>
        )}
        {rule.expectedPrevention && <Row label="Expected">{rule.expectedPrevention}</Row>}
        {rule.sourceSessionName && <Row label="Source">{rule.sourceSessionName}</Row>}
        {rule.lastSeenAt && <Row label="Last seen">{new Date(rule.lastSeenAt).toLocaleDateString()}</Row>}
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {rule.status === "needs_review" && (
          <>
            <Action onClick={() => void onPromote(rule.id)}>Promote</Action>
            <Action onClick={() => onDeleteDraft(rule.id, `Delete ${rule.title}?`)} danger>Delete</Action>
          </>
        )}
        {rule.status === "active" && (
          <Action onClick={() => onArchive(rule.id, `Archive ${rule.title}?`)}>Archive</Action>
        )}
        {rule.status === "retired" && (
          <>
            <Action onClick={() => onRestore(rule.id, `Restore ${rule.title}?`)}>Restore</Action>
            <Action onClick={() => onDeleteArchived(rule.id, `Delete archived ${rule.title}?`)} danger>Delete archived rule</Action>
          </>
        )}
        {rule.status === "low_confidence" && (
          <Action onClick={() => void onPatch(rule.id, { status: "needs_review" })}>Move to review</Action>
        )}
        <button type="button" onClick={() => setEditing((v) => !v)} className="rounded-md px-2 py-1 text-[11px] font-medium text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300">
          Edit
        </button>
        <button
          type="button"
          onClick={copy}
          className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </article>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-zinc-600">{label}</dt>
      <dd className="text-zinc-400">{children}</dd>
    </div>
  );
}

function Action({ onClick, active = false, danger = false, children }: { onClick: () => void; active?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
        active
          ? "bg-white/[0.09] text-zinc-100"
          : danger
            ? "text-red-300/80 hover:bg-red-400/[0.08] hover:text-red-200"
            : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300"
      }`}
    >
      {children}
    </button>
  );
}
