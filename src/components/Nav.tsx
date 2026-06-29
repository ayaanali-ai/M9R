"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Logo from "@/components/Logo";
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
      "A marketplace for proof-backed agent reputation — verify a track record before you trust it.",
    status: "In design",
    icon: <IconExchange />,
  },
  {
    name: "OathLedger",
    tagline:
      "An append-only custody ledger. Every agent action notarized into a tamper-evident chain.",
    status: "Researching",
    icon: <IconLedger />,
  },
  {
    name: "OathGuard",
    tagline:
      "Real-time enforcement gateway — block unapproved actions before they ever execute.",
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
    <nav className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.06] bg-black/70 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="flex items-center">
          <Logo size={24} />
        </Link>

        <div className="flex items-center gap-1.5 text-sm">
          {links.map((link) => {
            const active = pathname === link.href;
            if (link.href === "/agents") {
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className="hidden border border-lime/40 bg-lime/5 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-lime transition-colors hover:bg-lime/10 sm:inline-flex"
                >
                  {link.label}
                </Link>
              );
            }
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`hidden rounded-md px-2.5 py-1.5 transition-colors sm:inline ${
                  active ? "text-white" : "text-muted hover:text-white"
                }`}
              >
                {link.label}
              </Link>
            );
          })}

          {/* Future Expansions — hover/click dropdown with preview cards. */}
          <div
            ref={menuRef}
            className="relative hidden sm:block"
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
          >
            <button
              type="button"
              aria-expanded={open}
              aria-haspopup="true"
              onClick={() => setOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 transition-colors ${
                open ? "text-white" : "text-muted hover:text-white"
              }`}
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

            {/* Dropdown panel */}
            <div
              className={`absolute right-0 top-full pt-3 transition-all duration-200 ${
                open
                  ? "pointer-events-auto translate-y-0 opacity-100"
                  : "pointer-events-none -translate-y-1 opacity-0"
              }`}
            >
              <div className="w-[360px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0b0c]/95 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)] backdrop-blur-xl">
                <div className="border-b border-white/[0.06] px-4 py-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-lime">
                    Future Expansions
                  </p>
                  <p className="mt-1 text-[12px] leading-snug text-muted">
                    Where accountability goes next. Building the rails for a
                    verifiable agent economy.
                  </p>
                </div>

                <ul className="p-1.5">
                  {EXPANSIONS.map((x) => (
                    <li key={x.name}>
                      <div className="group flex cursor-default items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-white/[0.04]">
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-lime/25 bg-gradient-to-br from-lime/15 to-transparent text-[#d4445a]">
                          {x.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-semibold text-zinc-100">{x.name}</span>
                            <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-1.5 py-px font-mono text-[9px] uppercase tracking-wider text-zinc-500">
                              {x.status}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[12px] leading-snug text-muted">{x.tagline}</p>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>

                <Link
                  href="/roadmap"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between border-t border-white/[0.06] px-4 py-3 text-[12px] text-zinc-400 transition-colors hover:text-white"
                >
                  <span>See the full roadmap</span>
                  <span aria-hidden>→</span>
                </Link>
              </div>
            </div>
          </div>

          <Link
            href={signedIn ? "/dashboard" : "/auth"}
            className="ml-1.5 rounded-md bg-lime px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#64131f] active:scale-[0.97]"
          >
            {signedIn ? "Dashboard" : "Sign in"}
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
