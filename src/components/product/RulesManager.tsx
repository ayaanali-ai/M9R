"use client";

/**
 * RulesManager — the management surface for persistent rules.
 * ----------------------------------------------------------------------------
 * One client component used in two places so behavior never drifts:
 *   • /dashboard/rules  — inside the product shell (sidebar "Rules").
 *   • /rules            — standalone editor.
 *
 * Responsibilities:
 *   - Load saved rules from /api/rules (with search + status filter).
 *   - Inline edit, activate/deactivate, and delete via /api/rules/[id].
 *   - Link each rule back to the report(s) it was created from.
 *
 * Data shape comes from RuleListItem. Everything degrades gracefully: a clear
 * empty state when there are no rules, and inline errors on failure.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import ProductConfirmDialog from "@/components/product/ProductConfirmDialog";
import type { RuleListItem } from "@/lib/rules-service";

type StatusFilter = "active" | "inactive" | "all";
const DELETE_RULE_CONFIRM = "Delete this rule? It will be removed from the workspace.";

// Severity → subtle chip (mirrors the report view's restraint).
const severityChip: Record<"low" | "medium" | "high", string> = {
  high: "bg-red-500/10 text-red-300 border-red-500/30",
  medium: "bg-amber-500/10 text-amber-300 border-amber-500/30",
  low: "bg-zinc-500/10 text-zinc-400 border-zinc-500/30",
};

export default function RulesManager() {
  const [rules, setRules] = useState<RuleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("active");

  // Per-row action state
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<RuleListItem | null>(null);

  // --- Data loading --------------------------------------------------------

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      params.set("status", status);
      const res = await fetch(`/api/rules?${params.toString()}`);
      const json = (await res.json()) as { ok: true; rules: RuleListItem[] } | { error: string };
      if (!res.ok || !("ok" in json)) {
        setError(("error" in json && json.error) || `Failed to load (${res.status}).`);
        setRules([]);
        return;
      }
      setRules(json.rules);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error.");
      setRules([]);
    } finally {
      setLoading(false);
    }
  }, [query, status]);

  // Reload when status changes immediately; debounce the search box.
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // --- Mutations -----------------------------------------------------------

  async function patchRule(id: string, body: Record<string, unknown>) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/rules/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok: true; rule: RuleListItem } | { error: string };
      if (!res.ok || !("ok" in json)) {
        setError(("error" in json && json.error) || "Update failed.");
        return null;
      }
      // Patch the row in place (or drop it if it left the current filter).
      setRules((prev) =>
        prev
          .map((r) => (r.id === id ? json.rule : r))
          .filter((r) => (status === "active" ? r.isActive : status === "inactive" ? !r.isActive : true)),
      );
      return json.rule;
    } finally {
      setBusyId(null);
    }
  }

  async function removeRule(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/rules/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(json.error || "Delete failed.");
        return;
      }
      setRules((prev) => prev.filter((r) => r.id !== id));
      setPendingDelete(null);
    } finally {
      setBusyId(null);
    }
  }

  // --- Summary stats -------------------------------------------------------

  const stats = useMemo(() => {
    const totalApplied = rules.reduce((a, r) => a + r.timesApplied, 0);
    const inUse = rules.filter((r) => r.recentApplications > 0).length;
    return { count: rules.length, totalApplied, inUse };
  }, [rules]);

  // --- UI ------------------------------------------------------------------

  return (
    <div>
      {/* Summary strip */}
      <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-[#222] bg-[#222]">
        <Stat label="Rules" value={stats.count} />
        <Stat label="Total applications" value={stats.totalApplied} />
        <Stat label="Used recently" value={stats.inUse} />
      </div>

      {/* Controls */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, description, or leak type…"
          className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600 sm:max-w-sm"
        />
        <div className="flex items-center gap-1 rounded-lg border border-[#222] bg-[#0d0d0d] p-1 text-xs">
          {(["active", "inactive", "all"] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`rounded px-3 py-1.5 capitalize transition-colors ${
                status === s ? "bg-[#1a1a1a] text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* List */}
      <div className="mt-5 space-y-3">
        {loading && <SkeletonRows />}

        {!loading && rules.length === 0 && !error && (
          <div className="rounded-xl border border-dashed border-[#222] px-6 py-12 text-center">
            <p className="text-sm font-medium text-zinc-300">Your rules live here.</p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">
              Upload a trace, get a Blackbox Report, then hit
              {" "}&#34;Create rule&#34;{" "}
              on any recommendation &mdash; it lands here as a persistent guard for future runs.
            </p>
          </div>
        )}

        {!loading &&
          rules.map((rule) =>
            editingId === rule.id ? (
              <EditRow
                key={rule.id}
                rule={rule}
                busy={busyId === rule.id}
                onCancel={() => setEditingId(null)}
                onSave={async (patch) => {
                  const updated = await patchRule(rule.id, patch);
                  if (updated) setEditingId(null);
                }}
              />
            ) : (
              <RuleRow
                key={rule.id}
                rule={rule}
                busy={busyId === rule.id}
                onEdit={() => setEditingId(rule.id)}
                onToggleActive={() => patchRule(rule.id, { isActive: !rule.isActive })}
                onDelete={() => setPendingDelete(rule)}
              />
            ),
          )}
      </div>
      <ProductConfirmDialog
        open={pendingDelete !== null}
        title={pendingDelete ? `Delete ${pendingDelete.title}?` : "Delete this rule?"}
        description={DELETE_RULE_CONFIRM}
        confirmLabel="Delete rule"
        busy={pendingDelete !== null && busyId === pendingDelete.id}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void removeRule(pendingDelete.id);
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Row (read mode)                                                            */
/* -------------------------------------------------------------------------- */

function RuleRow({
  rule,
  busy,
  onEdit,
  onToggleActive,
  onDelete,
}: {
  rule: RuleListItem;
  busy: boolean;
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}) {
  const fromReport = rule.sourceReportIds.length > 0;
  return (
    <div
      className={`rounded-xl border border-[#222] bg-[#111] p-4 transition-opacity ${
        rule.isActive ? "" : "opacity-60"
      } ${busy ? "pointer-events-none opacity-50" : ""}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-zinc-100">{rule.title}</span>
            <Chip className={severityChip[rule.severity]}>{rule.severity}</Chip>
            {/* Status badge — always explicit (active / inactive). */}
            <Chip
              className={
                rule.isActive
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-zinc-600 bg-zinc-500/10 text-zinc-400"
              }
            >
              {rule.isActive ? "Active" : "Inactive"}
            </Chip>
            {rule.recentApplications > 0 && (
              <Chip className="border-emerald-500/30 bg-emerald-500/10 text-emerald-300">In use</Chip>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">{rule.description}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-zinc-600">
            <span>{rule.leakType}</span>
            <span className="text-zinc-500">
              applied <span className="text-zinc-300">{rule.timesApplied}</span>×
            </span>
            <span>created {formatDate(rule.createdAt)}</span>
            {rule.lastAppliedAt && <span>last used {timeAgo(rule.lastAppliedAt)}</span>}
            {/* Link back to the report(s) this rule came from. */}
            {fromReport && (
              <Link
                href="/dashboard/traces"
                className="inline-flex items-center gap-1 text-zinc-500 transition-colors hover:text-zinc-300"
              >
                <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" aria-hidden>
                  <path d="M4 2.5h5.5V8M9.5 2.5 3 9" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                source report
              </Link>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-1">
          <IconButton label="Edit" onClick={onEdit}>Edit</IconButton>
          <IconButton label={rule.isActive ? "Deactivate" : "Activate"} onClick={onToggleActive}>
            {rule.isActive ? "Deactivate" : "Activate"}
          </IconButton>
          <IconButton label="Delete" danger onClick={onDelete}>Delete</IconButton>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Row (edit mode)                                                            */
/* -------------------------------------------------------------------------- */

function EditRow({
  rule,
  busy,
  onCancel,
  onSave,
}: {
  rule: RuleListItem;
  busy: boolean;
  onCancel: () => void;
  onSave: (patch: { title: string; description: string; severity: string; fixNow: string }) => void;
}) {
  const [title, setTitle] = useState(rule.title);
  const [description, setDescription] = useState(rule.description);
  const [severity, setSeverity] = useState(rule.severity);
  const [fixNow, setFixNow] = useState(rule.fixNow);

  return (
    <div className="rounded-xl border border-zinc-700 bg-[#111] p-4">
      <div className="space-y-3">
        <Field label="Name">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
          />
        </Field>
        <Field label="Description">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
          />
        </Field>
        <Field label="Immediate fix">
          <textarea
            value={fixNow}
            onChange={(e) => setFixNow(e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-zinc-600"
          />
        </Field>
        <Field label="Severity">
          <div className="flex gap-1">
            {(["low", "medium", "high"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSeverity(s)}
                className={`rounded border px-3 py-1.5 text-xs capitalize transition-colors ${
                  severity === s ? severityChip[s] : "border-[#222] text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </Field>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <button
          onClick={() => onSave({ title, description, severity, fixNow })}
          disabled={busy || !title.trim()}
          className="rounded-lg bg-[#8f1d2c] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#a52a3a] disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button
          onClick={onCancel}
          disabled={busy}
          className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:border-zinc-500"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small atoms                                                                */
/* -------------------------------------------------------------------------- */

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-[#0d0d0d] px-4 py-3">
      <div className="text-xl font-semibold tabular-nums text-zinc-100">{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
    </div>
  );
}

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-medium ${className}`}>
      {children}
    </span>
  );
}

function IconButton({
  children,
  label,
  danger,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      className={`rounded border px-2.5 py-1 text-xs transition-colors ${
        danger
          ? "border-[#222] text-zinc-400 hover:border-red-500/40 hover:text-red-300"
          : "border-[#222] text-zinc-400 hover:border-zinc-500 hover:text-zinc-100"
      }`}
    >
      {children}
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function SkeletonRows() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl border border-[#222] bg-[#0d0d0d]" />
      ))}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Date helpers                                                               */
/* -------------------------------------------------------------------------- */

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
