"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/report/sample", label: "Sample report" },
  { href: "/find-run-log", label: "Find my run log" },
  { href: "/leaks", label: "Leak taxonomy" },
  { href: "/demo", label: "Analyze" },
];

export default function Nav() {
  const pathname = usePathname();
  const isHome = pathname === "/";
  if (!isHome && pathname !== "/report/sample" && pathname !== "/find-run-log" && pathname !== "/leaks" && pathname !== "/demo" && pathname !== "/submit" && pathname !== "/security" && pathname !== "/terms" && pathname !== "/privacy" && pathname !== "/acceptable-use" && pathname !== "/data-processing") {
    // render anyway for legal/detail pages
  }
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-[#1a1a1a] bg-black/80 backdrop-blur-sm">
      <div className="mx-auto max-w-6xl px-6 h-14 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-1.5">
          <span className="w-5 h-5 rounded bg-lime flex items-center justify-center">
            <span className="text-black text-xs font-bold">R</span>
          </span>
          <span className="text-base font-semibold tracking-tight">
            <span className="text-lime">Run</span>Leak
          </span>
        </Link>
        <div className="flex items-center gap-5 text-sm">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="text-muted hover:text-white transition-colors hidden sm:inline"
            >
              {link.label}
            </Link>
          ))}
          <Link
            href="/demo"
            className="bg-lime text-black px-4 py-1.5 rounded-md font-semibold text-sm hover:bg-[#b8e030] transition-colors"
          >
            Analyze an agent run
          </Link>
        </div>
      </div>
    </nav>
  );
}
