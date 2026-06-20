"use client";

import { useState } from "react";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const AUDIT_EMAIL = "tysonali989@gmail.com";

const statusTiles = [
  { label: "Current detector", value: "repeated context" },
  { label: "Current proof", value: "synthetic traces only" },
  { label: "Audit method", value: "manual / private review" },
  { label: "Customer claims", value: "none yet" },
];

const whatToSend = [
  "A redacted agent run log or trace JSON",
  "The agent framework or stack you used",
  "What felt expensive, slow, repetitive, or broken",
  "Whether I can publish an anonymized case study after approval",
];

const whatYouGetBack = [
  "affected steps",
  "repeated-context evidence",
  "estimated waste",
  "token / cost assumptions",
  "caveats",
  "recommended fix",
  "prevention plan if applicable",
];

export default function ClinicPage() {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [stack, setStack] = useState("");
  const [format, setFormat] = useState("");
  const [pain, setPain] = useState("");
  const [trace, setTrace] = useState("");
  const [permission, setPermission] = useState<"private" | "publish">("private");

  const permissionLabel =
    permission === "private"
      ? "Private audit only"
      : "May publish anonymized case study after approval";

  const subject = encodeURIComponent("RunLeak Trace Clinic Submission");
  const body = encodeURIComponent(
    [
      `Name: ${name}`,
      `Email or X handle: ${contact}`,
      `Agent stack: ${stack}`,
      `Trace format: ${format}`,
      `Permission level: ${permissionLabel}`,
      ``,
      `What felt expensive or broken:`,
      pain,
      ``,
      `Message / trace notes:`,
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
            Send one redacted agent run log. I&apos;ll manually inspect it with RunLeak and send
            back affected steps, repeated-context evidence, estimated waste, cost assumptions,
            caveats, and recommended fixes.
          </p>
        </div>

        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 mb-8">
          <div className="grid sm:grid-cols-2 gap-4">
            {statusTiles.map((tile) => (
              <div key={tile.label} className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] text-muted mb-1 font-mono">{tile.label}</div>
                <div className="text-sm font-mono">{tile.value}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-red/5 border border-red/20 rounded-lg p-4 mb-3 text-xs leading-relaxed">
          <span className="text-red font-semibold">Do not submit </span>
          API keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive
          data. Redact your trace before sending it.
        </div>

        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-4 mb-8 text-xs text-muted leading-relaxed">
          This composes a draft in your own mail client — your form text becomes the email body.
          Email bodies can be logged or cached, and very long traces may be truncated by the mail
          client. Paste only a short redacted excerpt; attach larger files yourself in your mail
          client after the draft opens.
        </div>

        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 mb-4">
          <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-3">
            What to send
          </div>
          <div className="space-y-2 text-sm">
            {whatToSend.map((item) => (
              <div key={item} className="flex items-start gap-2">
                <span className="text-lime mt-0.5">✓</span>
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 mb-8">
          <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-3">
            What you get back
          </div>
          <div className="space-y-2 text-sm">
            {whatYouGetBack.map((item) => (
              <div key={item} className="flex items-start gap-2">
                <span className="text-lime mt-0.5">✓</span>
                <span>{item}</span>
              </div>
            ))}
          </div>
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

          <Field label="Message / trace notes">
            <textarea
              value={trace}
              onChange={(e) => setTrace(e.target.value)}
              rows={8}
              placeholder="Paste a short redacted excerpt or notes here."
              className="form-input resize-y font-mono text-xs"
            />
          </Field>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            <button
              type="submit"
              className="bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors"
            >
              Open email draft
            </button>
            <a
              href="https://x.com/tysonali989"
              target="_blank"
              rel="noreferrer"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              DM on X
            </a>
          </div>
          <p className="text-xs text-muted">
            This form opens an email draft. RunLeak does not process or store traces through this
            page yet.
          </p>
        </form>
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
