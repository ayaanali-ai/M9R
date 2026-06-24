"use client";

import { useState } from "react";

// Referrals are only live once Supabase is configured. This public env var is
// inlined at build time and tells the client whether to enable the flow.
const REFERRALS_ENABLED = !!process.env.NEXT_PUBLIC_SUPABASE_URL;
const GOAL = 3;

type Progress = {
  code: string;
  count: number;
  remaining: number;
  goal: number;
  rewardStatus: "locked" | "earned" | "fulfilled";
};

export default function ReferralWidget() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [copied, setCopied] = useState(false);

  const link =
    progress && typeof window !== "undefined"
      ? `${window.location.origin}/trace-audit?ref=${progress.code}`
      : "";

  async function getLink(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email.");
      setStatus("error");
      return;
    }
    setStatus("loading");
    try {
      const res = await fetch("/api/referral", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<Progress> & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not create your link.");
      setProgress({
        code: body.code ?? "",
        count: body.count ?? 0,
        remaining: body.remaining ?? GOAL,
        goal: body.goal ?? GOAL,
        rewardStatus: body.rewardStatus ?? "locked",
      });
      setStatus("idle");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setStatus("error");
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="border border-lime/25 bg-lime/5 p-6">
      <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-lime">
        Referral offer
      </div>
      <h2 className="text-xl font-semibold tracking-tight">
        Refer 3, get a free Blackbox Report
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
        Share your link. When three people you refer each submit an audit request, you earn one free
        written Blackbox Report on a real trace. Fulfilled manually — no guaranteed savings, just a
        real forensic review.
      </p>

      {!REFERRALS_ENABLED ? (
        <div className="mt-4 border border-[#222] bg-[#111] p-4 text-sm text-muted">
          The referral program opens soon. In the meantime, you can still{" "}
          <a href="#request-audit" className="text-lime hover:underline">
            request an audit
          </a>
          .
        </div>
      ) : !progress ? (
        <form onSubmit={getLink} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className={`flex-1 border bg-[#111] px-3 py-2.5 text-sm text-white placeholder:text-muted focus:outline-none ${
              status === "error" ? "border-red/50" : "border-[#222] focus:border-lime/40"
            }`}
          />
          <button
            type="submit"
            disabled={status === "loading"}
            className="inline-flex justify-center rounded-md bg-lime px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#64131f] disabled:opacity-60"
          >
            {status === "loading" ? "Creating…" : "Get my referral link"}
          </button>
        </form>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Shareable link */}
          <div>
            <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-muted">
              Your referral link
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <code className="flex-1 truncate border border-[#222] bg-black px-3 py-2.5 font-mono text-xs text-white">
                {link}
              </code>
              <button
                onClick={copyLink}
                className="inline-flex justify-center rounded-md border border-[#333] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>

          {/* Progress */}
          <div>
            <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted">
              <span>Progress</span>
              <span>
                {progress.count} / {progress.goal} qualified
              </span>
            </div>
            <div className="flex gap-1.5">
              {Array.from({ length: progress.goal }).map((_, i) => (
                <div
                  key={i}
                  className={`h-2 flex-1 ${i < progress.count ? "bg-lime" : "bg-[#222]"}`}
                />
              ))}
            </div>
            {progress.rewardStatus !== "locked" ? (
              <p className="mt-3 border border-lime/35 bg-lime/5 p-3 text-sm text-lime">
                Reward earned — OathLock will reach out to deliver your free Blackbox Report.
              </p>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {progress.remaining} more qualified{" "}
                {progress.remaining === 1 ? "referral" : "referrals"} to go. A referral qualifies
                when someone uses your link and submits an audit request.
              </p>
            )}
          </div>
        </div>
      )}

      {status === "error" && error && (
        <p className="mt-3 text-sm text-red">{error}</p>
      )}
    </section>
  );
}
