"use client";

import Link from "next/link";
import SwornSeal from "@/components/SwornSeal";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

/* -------------------------------------------------------------------------- */
/* Primary navigation links                                                   */
/* -------------------------------------------------------------------------- */

const links = [
  // "Agents" is the flagship surface — the rule-quality loop starts here, so it
  // gets the featured chip treatment below.
  { href: "/agents", label: "Agents" },
  { href: "/report/sample", label: "Sample report" },
  { href: "/detectors", label: "Detectors" },
  { href: "/evidence", label: "Evidence" },
  { href: "/security", label: "Security" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/pricing", label: "Pricing" },
];

/* -------------------------------------------------------------------------- */
/* Future Expansions — the roadmap-beyond-the-roadmap, shown as rich previews */
/* -------------------------------------------------------------------------- */

type Expansion = {
  name: string;
  tagline: string;
  status: string;
  icon: React.ReactNode;
};

const EXPANSIONS: Expansion[] = [
  {
    name: "OathExchange",
    tagline:
      "A directory for comparing agents by record-backed run history and workspace fit.",
    status: "In design",
    icon: <IconExchange />,
  },
  {
    name: "OathLedger",
    tagline:
      "A repo timeline for sealed sessions, approved evidence, and bound workspace rules.",
    status: "Researching",
    icon: <IconLedger />,
  },
  {
    name: "OathGuard",
    tagline:
      "A policy-routing concept for carrying approved repo rules into agent starts.",
    status: "Concept",
    icon: <IconGuard />,
  },
];

export default function Nav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Reflect the signed-in session in the nav. Uses the same @supabase/ssr
  // browser client (cookie-backed) the server reads, so client and server agree.
  // `undefined` = still resolving (avoid flashing the wrong CTA on first paint).
  const [signedIn, setSignedIn] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let active = true;
    const supabase = createClient();
    if (!supabase) {
      // Resolve asynchronously (not a synchronous setState in the effect body)
      // so the nav settles to "signed out" right after mount, same as below.
      Promise.resolve().then(() => {
        if (active) setSignedIn(false);
      });
      return () => {
        active = false;
      };
    }
    supabase.auth.getUser().then(({ data }) => {
      if (active) setSignedIn(Boolean(data.user));
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session?.user));
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // Close the dropdown on outside click or Escape (it also closes on
  // mouse-leave and when an in-menu link is followed).
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <nav className="lp-header">
      <div className="lp-wrap lp-header-in">
        <Link href="/" className="lp-brand">
          <SwornSeal animated={false} className="lp-brand-mark" />
          OathLock
        </Link>

        <div className="flex items-center gap-4">
          <div className="lp-nav">
            {links.map((link) => {
              const active = pathname === link.href;
              if (link.href === "/agents") {
                return (
                  <Link key={link.href} href={link.href} className="lp-nav-chip">
                    {link.label}
                  </Link>
                );
              }
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  style={active ? { color: "var(--lp-ink)" } : undefined}
                >
                  {link.label}
                </Link>
              );
            })}

            {/* Future Expansions — hover/click dropdown with preview cards. */}
            <div
              ref={menuRef}
              className="relative"
              onMouseEnter={() => setOpen(true)}
              onMouseLeave={() => setOpen(false)}
            >
              <button
                type="button"
                aria-expanded={open}
                aria-haspopup="true"
                onClick={() => setOpen((v) => !v)}
                className="lp-nav-trigger"
                style={open ? { color: "var(--lp-ink)" } : undefined}
              >
                Future Expansions
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden
                  className={`mt-px transition-transform duration-200 ${open ? "rotate-180" : ""}`}
                >
                  <path d="m2.5 4.5 3.5 3 3.5-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              <div
                className={`absolute right-0 top-full pt-3 transition-all duration-200 ${
                  open ? "pointer-events-auto translate-y-0 opacity-100" : "pointer-events-none -translate-y-1 opacity-0"
                }`}
              >
                <div className="lp-menu">
                  <div className="lp-menu-head">
                    <p className="lp-menu-kicker">Future Expansions</p>
                    <p className="lp-menu-sub">
                      Repo-control surfaces built around records, rules, and agent access.
                    </p>
                  </div>
                  <ul className="p-1.5">
                    {EXPANSIONS.map((x) => (
                      <li key={x.name}>
                        <div className="lp-menu-item">
                          <span className="lp-menu-ico">{x.icon}</span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="lp-menu-name">{x.name}</span>
                              <span className="lp-menu-status">{x.status}</span>
                            </div>
                            <p className="lp-menu-tag">{x.tagline}</p>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Link href="/roadmap" onClick={() => setOpen(false)} className="lp-menu-foot">
                    <span>See the full roadmap</span>
                    <span aria-hidden>→</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>

          <Link href={signedIn ? "/dashboard" : "/auth"} className="lp-btn lp-btn-ghost lp-btn-sm">
            Enter workspace →
          </Link>
        </div>
      </div>
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/* Expansion icons — line-weight, on-brand                                    */
/* -------------------------------------------------------------------------- */

function IconExchange() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 8h13l-3-3M20 16H7l3 3" />
    </svg>
  );
}
function IconLedger() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="4" width="7" height="7" rx="1" />
      <rect x="13" y="13" width="7" height="7" rx="1" />
      <path d="M11 7.5h2a2 2 0 0 1 2 2v3.5M7.5 11v2a2 2 0 0 0 2 2H13" />
    </svg>
  );
}
function IconGuard() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M12 8v4M12 15.5h.01" />
    </svg>
  );
}
