"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import Logo from "@/components/Logo";
import { createClient } from "@/lib/supabase/browser";

const items = [
  ["/dashboard", "Dashboard", "grid"],
  ["/dashboard/traces", "Traces & reports", "trace"],
  ["/dashboard/rules", "Rules", "rule"],
  ["/dashboard/projects", "Projects", "project"],
  ["/dashboard/settings", "Settings", "settings"],
] as const;

export default function ProductShell({
  email,
  children,
}: {
  email: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const activeItem =
    items.find(([href]) => (href === "/dashboard" ? pathname === href : pathname.startsWith(href))) ??
    items[0];
  const initial = email.trim().charAt(0).toUpperCase() || "O";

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
          <Logo size={23} withWordmark={false} />
          <span>OathLock</span>
        </Link>

        <Link href="/dashboard/projects" className="workspace-switcher" aria-label="Current workspace">
          <span className="workspace-switcher-mark">D</span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block truncate text-xs font-medium text-zinc-300">Default workspace</span>
            <span className="mt-0.5 block text-[9px] text-zinc-600">Personal</span>
          </span>
          <svg className="h-3 w-3 text-zinc-700" viewBox="0 0 12 12" fill="none" aria-hidden>
            <path d="m3.5 5 2.5 2 2.5-2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>

        <div className="product-nav-label">Workspace</div>
        <nav className="product-nav" aria-label="Workspace navigation">
          {items.map(([href, label, icon]) => {
            const active = href === "/dashboard" ? pathname === href : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={active ? "product-nav-active" : ""}
              >
                <NavIcon name={icon} />
                <span>{label}</span>
                {active && <span className="product-nav-indicator" aria-hidden />}
              </Link>
            );
          })}
        </nav>

        <div className="product-sidebar-footer">
          <Link href="/traces/upload" className="sidebar-upload">
            <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" aria-hidden>
              <path d="M8 11V3m0 0L5 6m3-3 3 3M3 11.5V14h10v-2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Upload trace
          </Link>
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
        <header className="product-topbar">
          <div className="flex min-w-0 items-center gap-2">
            <span className="hidden text-[10px] text-zinc-700 sm:inline">Default workspace</span>
            <span className="hidden text-zinc-800 sm:inline">/</span>
            <span className="truncate text-xs font-medium text-zinc-400">{activeItem[1]}</span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/traces/upload" className="topbar-action">
              <svg className="h-3 w-3" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M7 10V2.5m0 0L4.5 5M7 2.5 9.5 5M2.5 10.5v1h9v-1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Upload trace</span>
            </Link>
            <Link href="/dashboard/settings" className="topbar-avatar" aria-label="Account settings">
              {initial}
            </Link>
          </div>
        </header>

        <main id="workspace-content" className="product-content" tabIndex={-1}>
          {children}
        </main>
      </div>

      <nav className="product-mobile-nav" aria-label="Mobile workspace navigation">
        {items.map(([href, label, icon]) => {
          const active = href === "/dashboard" ? pathname === href : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={active ? "product-mobile-active" : ""}
            >
              <NavIcon name={icon} />
              <span>{label === "Traces & reports" ? "Traces" : label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function NavIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="4" height="4" rx="1"/><rect x="11" y="3" width="4" height="4" rx="1"/><rect x="3" y="11" width="4" height="4" rx="1"/><rect x="11" y="11" width="4" height="4" rx="1"/></>,
    trace: <><path d="M3 5h7M3 9h12M3 13h9"/><circle cx="13" cy="5" r="2"/></>,
    rule: <><path d="M4 4h10v10H4z"/><path d="m6.5 9 1.5 1.5 3.5-4"/></>,
    project: <><path d="M2.5 5.5h5l1.5 2h6.5v7H2.5z"/><path d="M2.5 5.5v-2h5l1.5 2"/></>,
    settings: <><circle cx="9" cy="9" r="2.5"/><path d="M9 2.5v2M9 13.5v2M2.5 9h2M13.5 9h2M4.4 4.4l1.4 1.4M12.2 12.2l1.4 1.4M13.6 4.4l-1.4 1.4M5.8 12.2l-1.4 1.4"/></>,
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
