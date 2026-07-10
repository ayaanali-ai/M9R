"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import SwornSeal from "@/components/SwornSeal";
import { AgentMark } from "@/components/product/WorkspaceUI";
import { createClient } from "@/lib/supabase/browser";
import WorkspaceSwitcher from "@/components/product/WorkspaceSwitcher";
import AccountMenu from "@/components/product/AccountMenu";
import DashboardWalkthrough, {
  WalkthroughTrigger,
} from "@/components/product/DashboardWalkthrough";
import type { ProjectItem } from "@/lib/projects-service";
import type { WorkspacePlanUsage } from "@/lib/plan-limits-service";

// Primary workspace navigation, organized by what the user does. The Watchfloor
// is the flagship product area; the rest are clear destinations, not DB nouns.
const items = [
  ["/dashboard/agents", "The Watchfloor", "agent"],
  ["/dashboard/workspace-rules", "Rules", "rule"],
  ["/dashboard/projects", "Projects", "projects"],
  ["/dashboard/settings", "Settings", "settings"],
  ["/dashboard/help", "Help", "help"],
] as const;
const reviewerItems = [items[0], items[4]] as const;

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
  reviewerDemo = false,
  walkthroughCompleted = false,
  walkthroughPersistence = "local",
  children,
}: {
  email: string;
  userId: string;
  projects?: ProjectItem[];
  activeProjectId?: string | null;
  workspaceUsage?: WorkspacePlanUsage | null;
  reviewerDemo?: boolean;
  walkthroughCompleted?: boolean;
  walkthroughPersistence?: "settings" | "local";
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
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
    <div className="product-shell min-h-screen text-zinc-100">
      <a href="#workspace-content" className="product-skip-link">
        Skip to workspace
      </a>

      <aside className="product-sidebar">
        <Link href="/dashboard" className="product-brand">
          <SwornSeal className="h-[23px] w-[23px] shrink-0" />
          <span>OathLock</span>
        </Link>

        {reviewerDemo ? (
          <div className="mx-3 mt-3 rounded border border-[color:var(--ol-border-default)] bg-black/15 px-3 py-2.5">
            <p className="text-[10px] font-medium text-zinc-300">YC demo workspace</p>
            <p className="mt-0.5 text-[9px] uppercase tracking-wider text-zinc-600">
              Seeded · read-only data
            </p>
          </div>
        ) : (
          <WorkspaceSwitcher
            projects={projects}
            activeProjectId={activeProjectId}
            workspaceUsage={workspaceUsage}
          />
        )}

        <div className="product-nav-label">Workspace</div>
        <nav className="product-nav" aria-label="Workspace navigation">
          {visibleItems.map(([href, label, icon]) => {
            const active = pathname === href || pathname.startsWith(href + "/");
            return (
              <div key={href}>
                <Link
                  href={href}
                  data-tour={href === "/dashboard/workspace-rules" ? "nav-rules" : undefined}
                  aria-current={active ? "page" : undefined}
                  className={active ? "product-nav-active" : ""}
                >
                  <NavIcon name={icon} />
                  <span>{label}</span>
                  {active && <span className="product-nav-indicator" aria-hidden />}
                </Link>
                {href === "/dashboard/agents" && <SidebarAgentPicker watchfloorActive={active} />}
              </div>
            );
          })}
        </nav>

        <div className="product-sidebar-footer">
          {/* Upload now lives in the primary nav above; the footer stays focused
              on the account row. */}
          <div className="product-account">
            <span className="product-avatar">{initial}</span>
            <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-500">{email}</span>
            <button type="button" onClick={signOut} disabled={signingOut} aria-label="Sign out">
              {signingOut ? (
                <span className="product-mini-loader" />
              ) : (
                <svg viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M6 3H3.5v10H6M9 5l3 3-3 3M5 8h7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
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
            <span className="hidden truncate text-[10px] text-zinc-700 sm:inline">{activeWorkspaceName}</span>
            <span className="hidden text-zinc-800 sm:inline">/</span>
            <span className="truncate text-xs font-medium text-zinc-400">{activeItem[1]}</span>
          </div>
          <div className="flex items-center gap-2">
            <WalkthroughTrigger mode="reopened">How OathLock works</WalkthroughTrigger>
            {!reviewerDemo && (
              <>
                <Link href="/dashboard#quick-upload" className="topbar-action">
                  <svg className="h-3 w-3" viewBox="0 0 14 14" fill="none" aria-hidden>
                    <path d="M7 10V2.5m0 0L4.5 5M7 2.5 9.5 5M2.5 10.5v1h9v-1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>Upload trace</span>
                </Link>
                <AccountMenu email={email} userId={userId} />
              </>
            )}
          </div>
        </header>

        <main id="workspace-content" className="product-content" tabIndex={-1}>
          {children}
        </main>
      </div>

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

      <DashboardWalkthrough
        initialCompleted={walkthroughCompleted}
        persistence={walkthroughPersistence}
        reviewerDemo={reviewerDemo}
      />
    </div>
  );
}

function SidebarAgentPicker({ watchfloorActive }: { watchfloorActive: boolean }) {
  const searchParams = useSearchParams();
  const selectedAgent = searchParams.get("agent") ?? "all";

  return (
    <div className={`mx-3 mt-1 space-y-0.5 border-l border-[color:var(--ol-border-subtle)] pl-2 ${watchfloorActive ? "" : "opacity-70"}`} aria-label="Watchfloor agent filter">
      {AGENT_LINKS.map(([key, label]) => {
        const selected = selectedAgent === key;
        return (
          <Link
            key={key}
            href={key === "all" ? "/dashboard/agents" : `/dashboard/agents?agent=${key}`}
            className={`flex items-center gap-2 rounded px-2 py-1.5 text-[10px] transition ${selected ? "bg-[color:var(--ol-accent-soft)] text-zinc-200" : "text-zinc-600 hover:text-zinc-300"}`}
            aria-current={selected ? "true" : undefined}
          >
            <AgentMark agentKey={key} size={16} />
            <span>{label}</span>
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
