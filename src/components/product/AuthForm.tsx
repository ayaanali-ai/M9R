"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";

export default function AuthForm({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const supabase = createClient();
    if (!supabase) {
      setMessage({ tone: "error", text: "Authentication is not configured yet." });
      return;
    }

    setBusy(true);
    setMessage(null);
    const result = mode === "login"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
        });
    setBusy(false);

    if (result.error) {
      setMessage({ tone: "error", text: result.error.message });
      return;
    }
    if (mode === "signup" && !result.data.session) {
      setMessage({ tone: "success", text: "Check your email to confirm your account." });
      return;
    }
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <>
      <div className="mb-7">
        <h2 className="text-2xl font-semibold tracking-[-0.025em]">
          {mode === "login" ? "Sign in to OathLock" : "Create your workspace"}
        </h2>
        <p className="mt-2 text-sm text-zinc-500">
          {mode === "login" ? "Continue to your reports and rules." : "Start with one private workspace."}
        </p>
      </div>

      {!configured && (
        <div className="mb-4 rounded-xl bg-amber-500/[0.08] px-3.5 py-3 text-xs leading-relaxed text-amber-200 ring-1 ring-inset ring-amber-500/20">
          Add the Supabase URL and publishable key to enable authentication.
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="product-input" placeholder="you@company.com" />
        </Field>
        <Field label="Password">
          <input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="product-input" placeholder="At least 8 characters" />
        </Field>
        {message && (
          <div role="status" className={`rounded-xl px-3.5 py-3 text-xs ring-1 ring-inset ${message.tone === "error" ? "bg-red-500/[0.08] text-red-200 ring-red-500/20" : "bg-emerald-500/[0.08] text-emerald-200 ring-emerald-500/20"}`}>
            {message.text}
          </div>
        )}
        <button disabled={busy || !configured} className="w-full rounded-xl bg-[#8f1d2c] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#a62b3b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b34a58] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
      </form>

      <button onClick={() => { setMode(mode === "login" ? "signup" : "login"); setMessage(null); }} className="mt-5 text-sm text-zinc-500 transition hover:text-zinc-200">
        {mode === "login" ? "New to OathLock? Create an account" : "Already have an account? Sign in"}
      </button>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-medium text-zinc-400">{label}</span>{children}</label>;
}
