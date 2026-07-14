"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import SwornSeal from "@/components/SwornSeal";
import { AgentMark } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/browser";
import WorkspaceSwitcher from "@/components/product/WorkspaceSwitcher";
import AccountMenu from "@/components/product/AccountMenu";
import type { ProjectItem } from "@/lib/projects-service";
import type { WorkspacePlanUsage } from "@/lib/plan-limits-service";
import type { AgentStatusSummary } from "@/lib/agent-status-summary";

// Primary workspace navigation, organized by what the user does. The Watchfloor
// is the flagship product area; the rest are clear destinations, not DB nouns.
const items = [
  ["/dashboard/agents", "The Watchfloor", "agent"],
  ["/dashboard/callsigns", "Callsigns", "callsign"],
  ["/dashboard/workspace-rules", "Rules", "rule"],
  ["/dashboard/findings", "Findings", "finding"],
  ["/dashboard/projects", "Projects", "projects"],
  ["/dashboard/efficiency", "Efficiency", "efficiency"],
  ["/dashboard/settings", "Settings", "settings"],
  ["/dashboard/help", "Help", "help"],
] as const;
const reviewerItems = items.filter(([href]) => href === "/dashboard/agents" || href === "/dashboard/help");

// Agent picker nested under The Watchfloor: selecting an agent filters the
// board via the ?agent= search param (shareable, no client-state coupling).
const AGENT_LINKS = [
  ["all", "All agents"],
  ["claude-code", "Claude Code"],
  ["codex", "Codex"],
  ["cursor", "Cursor"],
  ["opencode", "OpenCode"],
  ["other", "Other"],
] as const;

export default function ProductShell({
  email,
  userId,
  projects = [],
  activeProjectId = null,
  workspaceUsage = null,
  agentStatus = {},
  reviewerDemo = false,
  children,
}: {
  email: string;
  userId: string;
  projects?: ProjectItem[];
  activeProjectId?: string | null;
  workspaceUsage?: WorkspacePlanUsage | null;
  agentStatus?: AgentStatusSummary;
  reviewerDemo?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mode, setMode] = useState<"day" | "night">("night");
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    // The pre-paint script in the dashboard layout already applied the persisted
    // mode; here we only sync React state to what is on the DOM.
    const root = document.querySelector(".wf-root");
    const current = root?.getAttribute("data-bs-mode");
    if (current === "day") queueMicrotask(() => setMode("day"));
  }, []);

  function toggleMode() {
    const next = mode === "day" ? "night" : "day";
    setMode(next);
    document.querySelector(".wf-root")?.setAttribute("data-bs-mode", next);
    try {
      window.localStorage.setItem("oathlock_mode", next);
    } catch {
      /* no persistence available */
    }
  }

  useEffect(() => {
    // Restore the collapse preference off the synchronous effect body.
    queueMicrotask(() => {
      try {
        setCollapsed(window.localStorage.getItem("oathlock_sidebar_collapsed") === "1");
      } catch {
        /* no persistence available */
      }
    });
  }, []);

  function toggleCollapsed() {
    setCollapsed((value) => {
      try {
        window.localStorage.setItem("oathlock_sidebar_collapsed", value ? "0" : "1");
      } catch {
        /* no persistence available */
      }
      return !value;
    });
  }
  const visibleItems = reviewerDemo ? reviewerItems : items;
  const activeItem =
    visibleItems.find(([href]) => (pathname === href || pathname.startsWith(href + "/"))) ??
    visibleItems[0];
  const initial = email.trim().charAt(0).toUpperCase() || "O";
  const activeWorkspaceName =
    reviewerDemo ? "YC demo workspace" :
    projects.find((p) => p.id === activeProjectId)?.name ?? projects[0]?.name ?? "Default workspace";

  async function signOut() {
    setSigningOut(true);
    await createClient()?.auth.signOut();
    router.replace("/");
    router.refresh();
  }

  return (
    <div className={`product-shell min-h-screen text-[color:var(--ol-text-primary)] ${collapsed ? "product-shell--collapsed" : ""}`.trim()}>
      <a href="#workspace-content" className="product-skip-link">
        Skip to workspace
      </a>

      <aside className="product-sidebar">
        {/* Collapsing has an explicit arrow; expanding is a click on the seal
            itself (Codex-style) — one control per direction, no dead-end. */}
        {collapsed ? (
          <button
            type="button"
            className="product-brand w-full"
            onClick={toggleCollapsed}
            aria-label="Expand sidebar"
            aria-expanded={false}
            title="Expand sidebar"
          >
            <SwornSeal className="h-[23px] w-[23px] shrink-0" />
            <span>OathLock</span>
          </button>
        ) : (
          <div className="flex items-center">
            <Link href="/dashboard" className="product-brand min-w-0 flex-1">
              <SwornSeal className="h-[23px] w-[23px] shrink-0" />
              <span>OathLock</span>
            </Link>
            <button
              type="button"
              className="product-collapse-btn"
              onClick={toggleCollapsed}
              aria-label="Collapse sidebar"
              aria-expanded={true}
              title="Collapse sidebar"
            >
              <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden>
                <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        )}

        {reviewerDemo ? (
          <div className="mx-3 mt-3 rounded border border-[color:var(--ol-border-default)] bg-black/15 px-3 py-2.5">
            <p className="text-[10px] font-medium text-[color:var(--ol-text-secondary)]">YC demo workspace</p>
            <p className="mt-0.5 text-[9px] uppercase tracking-wider text-[color:var(--ol-text-faint)]">
              Seeded · read-only data
            </p>
          </div>
        ) : (
          <div className="product-workspace-switcher">
            <WorkspaceSwitcher
              projects={projects}
              activeProjectId={activeProjectId}
              workspaceUsage={workspaceUsage}
            />
          </div>
        )}

        <div className="product-nav-label">Workspace</div>
        <nav className="product-nav" aria-label="Workspace navigation">
          {visibleItems.map(([href, label, icon]) => {
            const active = pathname === href || pathname.startsWith(href + "/");
            return (
              <div key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={active ? "product-nav-active" : ""}
                  data-tip={label}
                >
                  <NavIcon name={icon} />
                  <span className="product-nav-item-label">{label}</span>
                </Link>
                {href === "/dashboard/agents" && (
                  <SidebarAgentPicker watchfloorActive={active} agentStatus={agentStatus} />
                )}
              </div>
            );
          })}
        </nav>

        <div className="product-sidebar-footer">
          {/* Upload now lives in the primary nav above; the footer stays focused
              on the account row. */}
          <div className="product-account">
            <span className="product-avatar">{initial}</span>
            <span className="product-account-email min-w-0 flex-1 truncate text-[11px] text-[color:var(--ol-text-muted)]">{email}</span>
            <button
              type="button"
              className="product-signout"
              onClick={signOut}
              disabled={signingOut}
            >
              {signingOut ? <span className="product-mini-loader" /> : "Sign out"}
            </button>
          </div>
        </div>
      </aside>

      <div className="product-main-frame">
        <header
          className="product-topbar"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgb(156 33 48 / 0.08), transparent 38%)",
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="hidden truncate text-[10px] text-[color:var(--ol-text-faint)] sm:inline">{activeWorkspaceName}</span>
            <span className="hidden text-[color:var(--ol-text-faint)] sm:inline">/</span>
            <span className="truncate text-xs font-medium text-[color:var(--ol-text-secondary)]">{activeItem[1]}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="bs-mode-toggle"
              onClick={toggleMode}
              aria-pressed={mode === "night"}
              aria-label={mode === "day" ? "Switch to Night Watch" : "Switch to Day mode"}
              title={mode === "day" ? "Switch to Night Watch" : "Switch to Day mode"}
            >
              {mode === "day" ? (
                <svg viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M13.5 9.1A5.5 5.5 0 0 1 6.9 2.5 5.5 5.5 0 1 0 13.5 9.1Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                </svg>
              ) : (
                <svg viewBox="0 0 16 16" fill="none" aria-hidden>
                  <circle cx="8" cy="8" r="3.1" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.5 3.5l1.15 1.15M11.35 11.35 12.5 12.5M12.5 3.5l-1.15 1.15M4.65 11.35 3.5 12.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="bs-mode-toggle bs-mono"
              onClick={() => setPaletteOpen(true)}
              aria-haspopup="dialog"
              aria-label="Open command palette"
              style={{ fontSize: 10, letterSpacing: "0.08em", width: "auto", padding: "0 0.55rem" }}
            >
              ⌘K
            </button>
            <Link href="/dashboard/help" className="topbar-action">How OathLock works</Link>
            {!reviewerDemo && (
              <>
                <AccountMenu email={email} userId={userId} />
              </>
            )}
          </div>
        </header>

        <main id="workspace-content" className="product-content" tabIndex={-1}>
          {children}
        </main>
      </div>

      {paletteOpen && (
        <CommandPalette
          reviewerDemo={reviewerDemo}
          mode={mode}
          onToggleMode={toggleMode}
          onSignOut={() => void signOut()}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      <nav className="product-mobile-nav" aria-label="Mobile workspace navigation">
        {visibleItems.map(([href, label, icon]) => {
          const active = pathname === href || pathname.startsWith(href + "/");
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={active ? "product-mobile-active" : ""}
            >
              <NavIcon name={icon} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

    </div>
  );
}

// ---------------------------------------------------------------------------
// ⌘K operator palette — jump anywhere, filter agents, flip the mode, sign out.
// Review decisions deliberately do NOT live here; those stay explicit clicks
// on the Watchfloor (a recorded decision is never one blind keystroke).
// ---------------------------------------------------------------------------

type PaletteCommand = { id: string; label: string; hint: string; run: () => void };

function CommandPalette({
  reviewerDemo,
  mode,
  onToggleMode,
  onSignOut,
  onClose,
}: {
  reviewerDemo: boolean;
  mode: "day" | "night";
  onToggleMode: () => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const go = (href: string) => {
    router.push(href);
    onClose();
  };

  const commands: PaletteCommand[] = [
    { id: "floor", label: "Go to The Watchfloor", hint: "Floor", run: () => go("/dashboard/agents") },
    ...AGENT_LINKS.filter(([key]) => key !== "all").map(([key, label]): PaletteCommand => ({
      id: `agent-${key}`,
      label: `Watchfloor: ${label}`,
      hint: "Agent",
      run: () => go(`/dashboard/agents?agent=${key}`),
    })),
    ...(reviewerDemo
      ? []
      : [
          { id: "rules", label: "Go to Rules", hint: "Registry", run: () => go("/dashboard/workspace-rules") },
          { id: "projects", label: "Go to Projects", hint: "Registry", run: () => go("/dashboard/projects") },
          { id: "settings", label: "Go to Settings", hint: "Registry", run: () => go("/dashboard/settings") },
        ]),
    { id: "help", label: "Go to Help", hint: "Registry", run: () => go("/dashboard/help") },
    {
      id: "mode",
      label: mode === "day" ? "Switch to Night Watch" : "Switch to Day mode",
      hint: "Mode",
      run: () => {
        onToggleMode();
        onClose();
      },
    },
    { id: "signout", label: "Sign out", hint: "Account", run: () => onSignOut() },
  ];

  const q = query.trim().toLowerCase();
  const matches = q ? commands.filter((cmd) => cmd.label.toLowerCase().includes(q)) : commands;
  const active = Math.min(index, Math.max(0, matches.length - 1));

  // Window-level so palette keys work no matter which element holds focus.
  const keyStateRef = useRef({ matches, active });
  useEffect(() => {
    keyStateRef.current = { matches, active };
  }, [matches, active]);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { matches: current, active: activeIndex } = keyStateRef.current;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setIndex(Math.min(current.length - 1, activeIndex + 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setIndex(Math.max(0, activeIndex - 1));
      } else if (event.key === "Enter" && current[activeIndex]) {
        event.preventDefault();
        current[activeIndex].run();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="bs-palette-overlay" role="dialog" aria-modal="true" aria-label="Command palette">
      <button type="button" className="bs-palette-scrim" aria-label="Close command palette" onClick={onClose} />
      <div className="bs-palette">
        <div className="bs-palette-inputrow">
          <span className="bs-micro" aria-hidden>⌘K</span>
          <input
            ref={inputRef}
            className="bs-palette-input"
            placeholder="Jump to a page, agent, or action…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            aria-label="Search commands"
          />
        </div>
        <ul className="bs-palette-list" role="listbox" aria-label="Commands">
          {matches.length === 0 && <li className="bs-palette-empty bs-mono">No matching command</li>}
          {matches.map((cmd, i) => (
            <li key={cmd.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                className="bs-palette-item"
                data-active={i === active}
                onMouseEnter={() => setIndex(i)}
                onClick={() => cmd.run()}
              >
                <span className="min-w-0 flex-1 truncate">{cmd.label}</span>
                <span className="bs-micro">{cmd.hint}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="bs-palette-foot bs-micro">↑↓ move · Enter run · Esc close</div>
      </div>
    </div>
  );
}

function SidebarAgentPicker({
  watchfloorActive,
  agentStatus,
}: {
  watchfloorActive: boolean;
  agentStatus: AgentStatusSummary;
}) {
  const searchParams = useSearchParams();
  const selectedAgent = searchParams.get("agent") ?? "all";

  return (
    <div className={`wf-agent-picker ${watchfloorActive ? "" : "opacity-70"}`.trim()} aria-label="Watchfloor agent filter">
      <div className="wf-micro mb-1 mt-1 text-[color:var(--ol-text-faint)]">Agents</div>
      {AGENT_LINKS.map(([key, label]) => {
        const selected = selectedAgent === key;
        const status = key === "all" ? null : agentStatus[key];
        return (
          <Link
            key={key}
            href={key === "all" ? "/dashboard/agents" : `/dashboard/agents?agent=${key}`}
            aria-current={selected ? "true" : undefined}
            data-tip={label}
          >
            <AgentMark agentKey={key} size={17} />
            <span className="wf-agent-picker-label min-w-0 truncate">{label}</span>
            {status && (
              <span
                className="wf-agent-dot"
                data-connected={status.connected}
                data-live={status.live}
                aria-hidden
              />
            )}
          </Link>
        );
      })}
    </div>
  );
}

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="4" height="4" rx="1"/><rect x="11" y="3" width="4" height="4" rx="1"/><rect x="3" y="11" width="4" height="4" rx="1"/><rect x="11" y="11" width="4" height="4" rx="1"/></>,
    // Agent Workspace: a robot/agent head.
    agent: <><rect x="4" y="6" width="10" height="8" rx="2"/><path d="M9 3v3M6.5 9.5h.01M11.5 9.5h.01"/></>,
    trace: <><path d="M3 5h7M3 9h12M3 13h9"/><circle cx="13" cy="5" r="2"/></>,
    rule: <><path d="M4 4h10v10H4z"/><path d="m6.5 9 1.5 1.5 3.5-4"/></>,
    // Evidence: a document with lines.
    evidence: <><path d="M5 3h6l3 3v9H5z"/><path d="M10.5 3v3h3M7 9h4M7 12h4"/></>,
    // Projects: stacked layers.
    projects: <><path d="M9 3 2.5 6 9 9l6.5-3z"/><path d="M2.5 9.5 9 12.5l6.5-3M2.5 12.5 9 15.5l6.5-3"/></>,
    upload: <><path d="M9 12V3m0 0L5.5 6.5M9 3l3.5 3.5"/><path d="M3 11.5V15h12v-3.5"/></>,
    // Settings: a gear.
    settings: <><circle cx="9" cy="9" r="2.5"/><path d="M9 2.5v2M9 13.5v2M2.5 9h2M13.5 9h2M4.4 4.4l1.4 1.4M12.2 12.2l1.4 1.4M13.6 4.4l-1.4 1.4M5.8 12.2l-1.4 1.4"/></>,
    help: <><circle cx="9" cy="9" r="6"/><path d="M7.4 7a1.7 1.7 0 1 1 2.4 1.55c-.55.26-.8.65-.8 1.2M9 12.5h.01"/></>,
    // Callsign: a broadcasting beacon — concentric arcs around a center dot.
    callsign: <><circle cx="9" cy="9" r="1.3"/><path d="M6 6a4.2 4.2 0 0 1 6 0M4 4a7 7 0 0 1 10 0"/></>,
    // Finding: a magnifying glass over a record.
    finding: <><path d="M4.5 3h6l2.5 2.5V11h-8.5z"/><path d="M6.5 6.5h3M6.5 8.5h1.5"/><circle cx="12.5" cy="13" r="2"/><path d="m14.3 14.8 1.4 1.4"/></>,
    // Efficiency: three measured bars.
    efficiency: <><path d="M4.5 14V9M9 14V4.5M13.5 14v-3"/></>,
  };
  return (
    <svg
      className="h-4 w-4"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths[name]}
    </svg>
  );
}
