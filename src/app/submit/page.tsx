"use client";

import { useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";

const AGENT_TYPES = [
  "coding agent",
  "research agent",
  "customer support agent",
  "sales/outreach agent",
  "browser automation agent",
  "other",
] as const;

const SPEND_RANGES = [
  "$0–$50",
  "$50–$500",
  "$500–$5k",
  "$5k–$50k",
  "$50k+",
] as const;

export default function SubmitPage() {
  const [form, setForm] = useState({
    name: "",
    email: "",
    company: "",
    agentType: "",
    spendRange: "",
    traceText: "",
    confirmed: false,
  });
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!form.name.trim()) {
      setError("Name is required.");
      return;
    }
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError("A valid email address is required.");
      return;
    }
    if (!form.traceText.trim()) {
      setError("Trace text is required.");
      return;
    }
    if (!form.confirmed) {
      setError("Please confirm you removed sensitive data.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/submit-trace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });

      if (!res.ok) {
        let message = "Submission failed.";
        try {
          const data = await res.json();
          if (data.error) message = data.error;
        } catch {
          message = "Submission failed. Server returned an unexpected response.";
        }
        throw new Error(message);
      }

      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center px-6">
        <div className="max-w-lg text-center">
          <div className="w-14 h-14 rounded-full bg-green/10 border border-green/30 flex items-center justify-center mx-auto mb-5">
            <svg className="w-7 h-7 text-green" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold mb-3">Trace submitted</h1>
          <p className="text-muted text-sm mb-6 leading-relaxed">
            Your trace was submitted. I&apos;ll review it manually and reply by email. No
            automated report is generated yet.
          </p>
          <Link href="/" className="text-lime hover:underline text-sm">
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-24 pb-12">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Trace intake (hosted)
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-2">Manual intake for redacted traces</h1>
          <p className="text-muted text-sm leading-relaxed">
            The custody clinic is the default client-side path and does not upload or store traces.
            This separate hosted intake stores your submitted text for manual review. No automated
            blackbox report is generated yet. For the default browser-only path, use the{" "}
            <Link href="/clinic" className="text-lime hover:underline">custody clinic</Link>.
          </p>
          <div className="mt-3 inline-flex items-center gap-2 text-[11px] font-mono text-yellow-400 bg-yellow-400/5 border border-yellow-400/20 rounded px-2 py-1">
            ⚠ Do not submit API keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive data.
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 sm:p-8">
          <div className="grid sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium mb-1.5" htmlFor="name">Name *</label>
              <input
                id="name"
                type="text"
                name="name"
                value={form.name}
                onChange={handleChange}
                className="w-full bg-[#111] border border-[#222] rounded-lg px-4 py-2.5 text-sm text-white placeholder:text-muted focus:outline-none focus:border-lime/40"
                placeholder="Your name"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" htmlFor="email">Email *</label>
              <input
                id="email"
                type="email"
                name="email"
                value={form.email}
                onChange={handleChange}
                className="w-full bg-[#111] border border-[#222] rounded-lg px-4 py-2.5 text-sm text-white placeholder:text-muted focus:outline-none focus:border-lime/40"
                placeholder="you@company.com"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" htmlFor="company">Company / Project</label>
            <input
              id="company"
              type="text"
              name="company"
              value={form.company}
              onChange={handleChange}
              className="w-full bg-[#111] border border-[#222] rounded-lg px-4 py-2.5 text-sm text-white placeholder:text-muted focus:outline-none focus:border-lime/40"
              placeholder="Optional"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium mb-1.5" htmlFor="agentType">Agent type</label>
              <select
                id="agentType"
                name="agentType"
                value={form.agentType}
                onChange={handleChange}
                className="w-full bg-[#111] border border-[#222] rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-lime/40 appearance-none"
              >
                <option value="">Select type...</option>
                {AGENT_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5" htmlFor="spendRange">Monthly AI/API spend</label>
              <select
                id="spendRange"
                name="spendRange"
                value={form.spendRange}
                onChange={handleChange}
                className="w-full bg-[#111] border border-[#222] rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-lime/40 appearance-none"
              >
                <option value="">Select range...</option>
                {SPEND_RANGES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5" htmlFor="traceText">Trace / Run Log *</label>
            <div className="relative">
              <textarea
                id="traceText"
                name="traceText"
                value={form.traceText}
                onChange={handleChange}
                rows={10}
                className="w-full bg-[#111] border border-[#222] rounded-lg p-4 text-sm font-mono text-white placeholder:text-muted focus:outline-none focus:border-lime/40 resize-y scrollbar-thin"
                placeholder="Paste your agent trace here..."
                spellCheck={false}
              />
              <div className="mt-2 bg-red/5 border border-red/20 rounded p-2.5">
                <p className="text-[11px] text-red/80 leading-relaxed">
                  Do not upload secrets, API keys, customer PII, or confidential source code. Redact your trace before submitting.
                </p>
              </div>
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.confirmed}
              onChange={(e) => setForm((prev) => ({ ...prev, confirmed: e.target.checked }))}
              className="mt-0.5 accent-lime"
            />
            <span className="text-sm text-muted leading-relaxed">
              I confirm I removed secrets, private keys, customer PII, and confidential source code before submitting.
            </span>
          </label>

          {error && (
            <div className="bg-red/10 border border-red/30 rounded-lg p-3 text-sm text-red">{error}</div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? "Submitting..." : "Submit redacted trace"}
          </button>

          <p className="text-[11px] text-center text-muted">
            By submitting, you agree to our{" "}
            <Link href="/terms" className="text-lime hover:underline">Terms</Link> and{" "}
            <Link href="/privacy" className="text-lime hover:underline">Privacy Policy</Link>.
            We do not train on uploaded traces.
          </p>
        </form>
      </main>
    </div>
  );
}
