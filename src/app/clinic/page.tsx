"use client";

import { useState } from "react";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const AUDIT_EMAIL = "audit@runleak.dev";

export default function ClinicPage() {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [stack, setStack] = useState("");
  const [format, setFormat] = useState("");
  const [pain, setPain] = useState("");
  const [trace, setTrace] = useState("");
  const [permission, setPermission] = useState<"private" | "publish">("private");

  const subject = encodeURIComponent("RunLeak trace audit request");
  const body = encodeURIComponent(
    [
      `Name: ${name}`,
      `Email or X handle: ${contact}`,
      `Agent stack: ${stack}`,
      `Trace format: ${format}`,
      `Permission: ${permission === "private" ? "Private audit only" : "May publish anonymized case study after approval"}`,
      ``,
      `What felt expensive or broken:`,
      pain,
      ``,
      `Trace (redacted):`,
      trace,
    ].join("\n"),
  );
  const mailto = `mailto:${AUDIT_EMAIL}?subject=${subject}&body=${body}`;

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Trace Clinic
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            Get a private RunLeak trace audit.
          </h1>
          <p className="text-sm text-muted leading-relaxed">
            Send one redacted agent run log. I&apos;ll return affected steps, repeated-context
            evidence, estimated waste, cost assumptions, caveats, and recommended fixes.
          </p>
        </div>

        <div className="bg-yellow-400/5 border border-yellow-400/20 rounded-lg p-4 mb-3 text-xs text-yellow-100 leading-relaxed">
          <span className="text-yellow-400 font-semibold">This form opens an email draft for now. </span>
          Do not submit secrets or customer-sensitive data. Nothing is stored, processed,
          deleted, or redacted server-side from this page — submitting just composes an email
          to {AUDIT_EMAIL} in your local mail client.
        </div>
        <div className="bg-red/5 border border-red/20 rounded-lg p-4 mb-3 text-xs text-muted leading-relaxed">
          <span className="text-red font-semibold">Do not submit </span>
          API keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive
          data. Redact at the CLI before sending.
        </div>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4 mb-8 text-xs text-muted leading-relaxed">
          Or DM me on X:{" "}
          <a
            href="https://x.com/joinRunLeak"
            target="_blank"
            rel="noreferrer"
            className="text-lime hover:underline"
          >
            @joinRunLeak
          </a>
          .
        </div>

        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            window.location.href = mailto;
          }}
        >
          <Field label="Name">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="form-input"
              required
            />
          </Field>
          <Field label="Email or X handle">
            <input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              className="form-input"
              required
            />
          </Field>
          <Field label="Agent stack">
            <input
              value={stack}
              onChange={(e) => setStack(e.target.value)}
              placeholder="e.g. LangGraph + Claude + custom tools"
              className="form-input"
            />
          </Field>
          <Field label="Trace format">
            <input
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              placeholder="LangSmith JSON, OTel GenAI, custom JSON, …"
              className="form-input"
            />
          </Field>
          <Field label="What felt expensive or broken?">
            <textarea
              value={pain}
              onChange={(e) => setPain(e.target.value)}
              rows={4}
              className="form-input resize-y"
            />
          </Field>
          <Field label="Paste trace or upload file">
            <textarea
              value={trace}
              onChange={(e) => setTrace(e.target.value)}
              rows={8}
              placeholder="Paste a redacted trace here, or attach a file in the email after submitting."
              className="form-input resize-y font-mono text-xs"
            />
          </Field>

          <fieldset>
            <legend className="text-[11px] font-mono text-muted uppercase tracking-wider mb-2">
              Permission level
            </legend>
            <div className="space-y-2 text-sm">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  checked={permission === "private"}
                  onChange={() => setPermission("private")}
                  className="mt-1"
                />
                <span>Private audit only</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  checked={permission === "publish"}
                  onChange={() => setPermission("publish")}
                  className="mt-1"
                />
                <span>May publish anonymized case study after approval</span>
              </label>
            </div>
          </fieldset>

          <button
            type="submit"
            className="bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors"
          >
            Submit redacted trace
          </button>
          <p className="text-xs text-muted">
            Submitting opens your email client to {AUDIT_EMAIL}. There is no server-side intake
            on this page. Nothing here is stored, processed, deleted, or redacted automatically.
          </p>
        </form>

        <div className="mt-10 text-center">
          <Link href="/report/sample" className="text-muted text-sm hover:text-white">
            View sample report →
          </Link>
        </div>
      </main>
      <Footer />
      <style>{`
        .form-input {
          width: 100%;
          background: #111;
          border: 1px solid #222;
          border-radius: 8px;
          padding: 10px 12px;
          color: white;
          font-size: 14px;
          outline: none;
        }
        .form-input:focus { border-color: rgba(195, 247, 58, 0.4); }
      `}</style>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1.5 block">
        {label}
      </span>
      {children}
    </label>
  );
}
