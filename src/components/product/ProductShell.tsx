"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Logo from "@/components/Logo";
import { createClient } from "@/lib/supabase/browser";

const items = [
  ["/dashboard", "Dashboard", "grid"],
  ["/dashboard/traces", "Traces & reports", "trace"],
  ["/dashboard/rules", "Rules", "rule"],
  ["/dashboard/projects", "Projects", "project"],
  ["/dashboard/settings", "Settings", "settings"],
] as const;

export default function ProductShell({ email, children }: { email: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  async function signOut() {
    await createClient()?.auth.signOut();
    router.replace("/");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-[#09090a] text-zinc-100">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 border-r border-white/[0.06] bg-[#0c0c0d] p-3 md:flex md:flex-col">
        <Link href="/dashboard" className="flex h-11 items-center gap-2.5 px-2"><Logo size={24} /><span className="text-sm font-semibold">OathLock</span></Link>
        <nav className="mt-5 space-y-1" aria-label="Workspace">
          {items.map(([href, label, icon]) => {
            const active = href === "/dashboard" ? pathname === href : pathname.startsWith(href);
            return <Link key={href} href={href} className={`flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition ${active ? "bg-white/[0.07] text-zinc-100" : "text-zinc-500 hover:bg-white/[0.035] hover:text-zinc-200"}`}><NavIcon name={icon} /><span>{label}</span></Link>;
          })}
        </nav>
        <div className="mt-auto border-t border-white/[0.06] pt-3">
          <div className="truncate px-2.5 text-xs text-zinc-500">{email}</div>
          <button onClick={signOut} className="mt-2 w-full rounded-lg px-2.5 py-2 text-left text-xs text-zinc-500 transition hover:bg-white/[0.035] hover:text-zinc-200">Sign out</button>
        </div>
      </aside>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-white/[0.06] bg-[#09090a]/90 px-4 backdrop-blur md:hidden">
        <Logo size={24} />
        <Link href="/dashboard/settings" className="max-w-44 truncate text-xs text-zinc-500">{email}</Link>
      </header>
      <main className="md:pl-60">
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-7 sm:py-10">{children}</div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-white/[0.07] bg-[#0c0c0d]/95 p-1.5 backdrop-blur md:hidden">
        {items.map(([href, label, icon]) => {
          const active = href === "/dashboard" ? pathname === href : pathname.startsWith(href);
          return <Link key={href} href={href} aria-label={label} className={`flex min-h-11 items-center justify-center rounded-lg ${active ? "bg-white/[0.07] text-zinc-100" : "text-zinc-600"}`}><NavIcon name={icon} /></Link>;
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
  return <svg className="h-4 w-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{paths[name]}</svg>;
}
