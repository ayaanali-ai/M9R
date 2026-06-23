"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo from "@/components/Logo";

const links = [
  { href: "/", label: "Home" },
  { href: "/report/sample", label: "Blackbox Report" },
  { href: "/detectors", label: "Detectors" },
  { href: "/evidence", label: "Evidence" },
  { href: "/security", label: "Security" },
  { href: "/trace-audit", label: "Audit" },
];

export default function Nav() {
  const pathname = usePathname();
  const isHome = pathname === "/";
  if (!isHome && pathname !== "/report/sample" && pathname !== "/find-run-log" && pathname !== "/detectors" && pathname !== "/leaks" && pathname !== "/demo" && pathname !== "/submit" && pathname !== "/security" && pathname !== "/terms" && pathname !== "/privacy" && pathname !== "/acceptable-use" && pathname !== "/data-processing") {
    // render anyway for legal/detail pages
  }
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-[#1a1a1a] bg-black/80 backdrop-blur-sm">
      <div className="mx-auto max-w-6xl px-6 h-14 flex items-center justify-between">
        <Link href="/" className="flex items-center">
          <Logo size={24} />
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
            href="/trace-audit"
            className="bg-lime text-white px-4 py-1.5 rounded-md font-semibold text-sm hover:bg-[#64131f] transition-colors"
          >
            Request audit
          </Link>
        </div>
      </div>
    </nav>
  );
}
