import { redirect } from "next/navigation";
import AuthForm from "@/components/product/AuthForm";
import Logo from "@/components/Logo";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AuthPage() {
  const supabase = await createClient();
  const { data } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  if (data.user) redirect("/dashboard");

  return (
    <main className="grid min-h-screen bg-[#09090a] text-zinc-100 lg:grid-cols-[1.05fr_0.95fr]">
      <section className="hidden border-r border-white/[0.06] p-10 lg:flex lg:flex-col">
        <Logo size={28} />
        <div className="my-auto max-w-xl">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#b34a58]">
            OathLock workspace
          </div>
          <h1 className="mt-5 text-5xl font-semibold leading-[1.05] tracking-[-0.045em]">
            Trace what happened. Prevent it next time.
          </h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-zinc-400">
            A focused workspace for AI execution traces, Blackbox Reports, and persistent prevention rules.
          </p>
        </div>
        <p className="text-xs text-zinc-600">Evidence stays scoped to your workspace.</p>
      </section>
      <section className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-10 lg:hidden"><Logo size={28} /></div>
          <AuthForm configured={Boolean(supabase)} />
        </div>
      </section>
    </main>
  );
}
