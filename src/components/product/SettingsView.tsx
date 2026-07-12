"use client";

/**
 * SettingsView — the full, built-out settings surface.
 * ----------------------------------------------------------------------------
 * Five sections, Linear-style: Account, Subscription, API keys, Data & privacy,
 * and Preferences — plus a danger zone. Everything that can be real is real
 * (copy id, export download, clear data, local preferences); sections that
 * depend on systems we haven't shipped say so honestly with a roadmap chip,
 * rather than faking buttons.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const SECTIONS = [
  ["account", "Account"],
  ["subscription", "Subscription"],
  ["api-keys", "API keys"],
  ["data", "Data & privacy"],
  ["preferences", "Preferences"],
] as const;

export default function SettingsView({ email, userId }: { email: string; userId: string }) {
  const initial = email.trim().charAt(0).toUpperCase() || "O";

  return (
    <div className="settings-layout">
      {/* Sticky in-page section nav (desktop). */}
      <nav className="settings-nav" aria-label="Settings sections">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="settings-nav-link">
            {label}
          </a>
        ))}
      </nav>

      <div className="min-w-0 space-y-4">
        <AccountSection email={email} userId={userId} initial={initial} />
        <SubscriptionSection />
        <ApiKeysSection />
        <DataPrivacySection />
        <PreferencesSection />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Account                                                                    */
/* -------------------------------------------------------------------------- */

function AccountSection({ email, userId, initial }: { email: string; userId: string; initial: string }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [ensuring, setEnsuring] = useState(false);
  const [ensureNotice, setEnsureNotice] = useState<string | null>(null);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(userId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard may be unavailable; ignore */
    }
  }

  // One-click repair: guarantees a "Default workspace" exists for this account.
  // Useful for users created before the signup trigger reliably provisioned one.
  async function ensureDefaultWorkspace() {
    setEnsuring(true);
    setEnsureNotice(null);
    try {
      const res = await fetch("/api/projects/ensure-default", { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        project?: { name: string };
      };
      if (!res.ok || !json.ok) {
        setEnsureNotice(json.error || "Couldn't ensure a workspace.");
        return;
      }
      setEnsureNotice(`Workspace ready: ${json.project?.name ?? "Default workspace"}.`);
      router.refresh();
    } finally {
      setEnsuring(false);
    }
  }

  return (
    <Section id="account" title="Account" description="Who you're signed in as.">
      <div className="flex items-center gap-3.5">
        <span className="settings-avatar">{initial}</span>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-[color:var(--ol-text-primary)]">{email}</div>
          <div className="text-[12px] text-[color:var(--ol-text-muted)]">Personal account</div>
        </div>
      </div>

      <dl className="mt-5 space-y-3.5 border-t border-[color:var(--ol-border-subtle)] pt-5 text-[13px]">
        <Row label="Email">
          <span className="text-[color:var(--ol-text-secondary)]">{email}</span>
        </Row>
        <Row label="User ID">
          <div className="flex items-center gap-2">
            <span className="ol-mono break-all text-[12px] text-[color:var(--ol-text-muted)]">{userId}</span>
            <button onClick={copyId} className="ol-btn ol-btn--secondary ol-btn--sm">
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </Row>
      </dl>

      {/* Workspace repair — idempotent guarantee that a Default workspace exists. */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--ol-border-subtle)] pt-5">
        <div>
          <div className="text-[13px] text-[color:var(--ol-text-primary)]">Default workspace</div>
          <p className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">
            Ensure your account has a workspace for traces and rules. Safe to run anytime.
          </p>
        </div>
        <button onClick={ensureDefaultWorkspace} disabled={ensuring} className="ol-btn ol-btn--secondary">
          {ensuring ? "Checking…" : "Ensure default workspace"}
        </button>
      </div>
      {ensureNotice && <p className="mt-2.5 text-[12px] text-[color:var(--ol-text-secondary)]">{ensureNotice}</p>}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Subscription / Billing                                                     */
/* -------------------------------------------------------------------------- */

function SubscriptionSection() {
  return (
    <Section id="subscription" title="Subscription" description="Your plan and billing.">
      <div className="ol-row flex flex-wrap items-center justify-between gap-4 p-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-[color:var(--ol-text-primary)]">Free</span>
            <span className="ol-lozenge ol-lozenge--ok">Current plan</span>
          </div>
          <p className="mt-1 text-[12px] text-[color:var(--ol-text-muted)]">
            Unlimited local analysis. Upload, generate reports, and create rules — no card required.
          </p>
        </div>
        <button className="ol-btn ol-btn--secondary" disabled title="Paid plans open in a later release">
          Manage billing
        </button>
      </div>
      <p className="mt-3 text-[12px] text-[color:var(--ol-text-muted)]">
        Usage-based team plans are on the way. You&apos;ll be able to manage payment methods and
        invoices here.
      </p>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* API keys                                                                   */
/* -------------------------------------------------------------------------- */

function ApiKeysSection() {
  return (
    <Section
      id="api-keys"
      title="API keys"
      description="Programmatic access to upload traces and pull reports."
      badge="Roadmap"
    >
      <div className="ol-empty">
        <div className="ol-empty__glyph">
          <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" aria-hidden>
            <circle cx="5.5" cy="8" r="3" stroke="currentColor" strokeWidth="1.3" />
            <path d="M8.5 8H14M12 8v2.5M14 8v2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
        </div>
        <p className="mt-3 text-[13px] text-[color:var(--ol-text-secondary)]">No API keys yet</p>
        <p className="mx-auto mt-1 max-w-xs text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
          A CLI and REST API for piping traces straight from your agents are coming. Keys you create
          will live here, shown once at creation.
        </p>
        <button className="ol-btn ol-btn--secondary mt-4" disabled>
          Create key
        </button>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Data & privacy                                                             */
/* -------------------------------------------------------------------------- */

function DataPrivacySection() {
  const router = useRouter();
  const [exporting, setExporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function exportData() {
    setExporting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/account/export");
      if (!res.ok) {
        setNotice(res.status === 401 ? "Sign in to export your data." : "Export failed.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `oathlock-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }

  async function clearData() {
    setClearing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/account/purge", { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; deleted?: { traces: number; rules: number } };
      if (!res.ok || !json.ok) {
        setNotice(json.error || "Couldn't clear data.");
        return;
      }
      setNotice(`Cleared ${json.deleted?.traces ?? 0} traces and ${json.deleted?.rules ?? 0} rules.`);
      setConfirming(false);
      setConfirmText("");
      router.refresh();
    } finally {
      setClearing(false);
    }
  }

  return (
    <Section id="data" title="Data & privacy" description="Your evidence stays scoped to your workspace.">
      {/* Export */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-1">
        <div>
          <div className="text-[13px] text-[color:var(--ol-text-primary)]">Export your data</div>
          <p className="mt-0.5 text-[12px] text-[color:var(--ol-text-muted)]">Download projects, traces, and rules as JSON.</p>
        </div>
        <button onClick={exportData} disabled={exporting} className="ol-btn ol-btn--secondary">
          {exporting ? "Preparing…" : "Export"}
        </button>
      </div>

      <div className="my-4 border-t border-[color:var(--ol-border-subtle)]" />

      {/* Danger zone — the one gated hard-delete lives inside the destructive zone. */}
      <div className="ol-destructive-zone">
        <p className="ol-destructive-zone__label">Danger zone</p>
        <p className="text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">
          Clearing data soft-deletes every trace and rule in your account. This can&apos;t be undone
          from the app.
        </p>

        {confirming ? (
          <div className="mt-3">
            <p className="text-[12px] text-[color:var(--ol-text-secondary)]">
              Type <span className="ol-mono text-[color:var(--ol-text-primary)]">DELETE</span> to confirm:
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                className="product-input w-32"
                placeholder="DELETE"
              />
              <button
                onClick={clearData}
                disabled={confirmText !== "DELETE" || clearing}
                className="ol-btn ol-btn--danger"
              >
                {clearing ? "Clearing…" : "Clear all data"}
              </button>
              <button onClick={() => setConfirming(false)} className="ol-btn ol-btn--ghost ol-btn--sm">
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button onClick={() => setConfirming(true)} className="ol-btn ol-btn--danger mt-3">
            Clear all data
          </button>
        )}

        {notice && <p className="mt-2.5 text-[12px] text-[color:var(--ol-text-secondary)]" role="status">{notice}</p>}
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Preferences (persisted locally)                                            */
/* -------------------------------------------------------------------------- */

const PREFS = [
  ["reduceMotion", "Reduce motion", "Minimize animations and transitions across the app."],
  ["applyRulesDefault", "Apply rules by default", "Pre-enable the Before/After comparison when generating a report."],
  ["compactReports", "Compact report density", "Tighter spacing in Blackbox Reports for dense reading."],
] as const;

function PreferencesSection() {
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [loaded, setLoaded] = useState(false);

  // Load once on mount; preferences are per-browser (localStorage). Reading
  // happens after an async tick so we never set state synchronously in render,
  // and SSR (no localStorage) stays clean.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let value: Record<string, boolean> = {};
      try {
        const raw = localStorage.getItem("oathlock:prefs");
        value = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
      } catch {
        value = {};
      }
      await Promise.resolve();
      if (!cancelled) {
        setPrefs(value);
        setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function toggle(key: string) {
    setPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem("oathlock:prefs", JSON.stringify(next));
      } catch {
        /* storage may be unavailable; ignore */
      }
      return next;
    });
  }

  return (
    <Section id="preferences" title="Preferences" description="Personal tweaks, saved on this device.">
      <div className="divide-y divide-[color:var(--ol-border-subtle)]">
        {PREFS.map(([key, label, desc]) => (
          <div key={key} className="flex items-center justify-between gap-4 py-3.5">
            <div className="min-w-0">
              <div className="text-[13px] text-[color:var(--ol-text-primary)]">{label}</div>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[color:var(--ol-text-muted)]">{desc}</p>
            </div>
            <button
              role="switch"
              aria-checked={Boolean(prefs[key])}
              aria-label={label}
              onClick={() => toggle(key)}
              disabled={!loaded}
              className={`settings-toggle ${prefs[key] ? "settings-toggle-on" : ""}`}
            >
              <span className="settings-toggle-knob" />
            </button>
          </div>
        ))}
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared atoms                                                               */
/* -------------------------------------------------------------------------- */

function Section({
  id,
  title,
  description,
  badge,
  children,
}: {
  id: string;
  title: string;
  description: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="ol-panel scroll-mt-24 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="bs-micro">{title}</div>
          <p className="mt-1.5 text-[13px] font-medium text-[color:var(--ol-text-primary)]">{description}</p>
        </div>
        {badge && <span className="ol-lozenge ol-lozenge--muted">{badge}</span>}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-[color:var(--ol-border-subtle)] py-2.5 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[9rem_1fr] sm:items-baseline">
      <dt className="bs-micro">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
