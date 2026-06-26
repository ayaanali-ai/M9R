"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo from "@/components/Logo";

const links = [
  { href: "/report/sample", label: "Blackbox Report" },
  { href: "/detectors", label: "Detectors" },
  { href: "/evidence", label: "Evidence" },
  { href: "/security", label: "Security" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/pricing", label: "Pricing" },
];

export default function Nav() {
  const pathname = usePathname();

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-[#1a1a1a] bg-black/80 backdrop-blur-sm">
      <div className="mx-auto max-w-6xl px-6 h-14 flex items-center justify-between">
        <Link href="/" className="flex items-center">
          <Logo size={24} />
        </Link>
        <div className="flex items-center gap-4 text-sm">
          {links.map((link) => {
            const active = pathname === link.href;
            if (link.href === "/report/sample") {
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
                className={`hidden transition-colors sm:inline ${
                  active ? "text-white" : "text-muted hover:text-white"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
          <Link
            href="/auth"
            className="rounded-md bg-lime px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#64131f] active:scale-[0.97]"
          >
            Sign in
          </Link>
        </div>
      </div>
    </nav>
  );
}
