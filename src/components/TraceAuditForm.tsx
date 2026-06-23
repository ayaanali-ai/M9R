"use client";

import { useState } from "react";

const formatOptions = [
  "LangSmith export",
  "Langfuse export",
  "OpenTelemetry GenAI spans",
  "Raw JSON trace",
  "Generic JSON/CSV",
  "Generic tool-call logs",
];

export default function TraceAuditForm() {
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("submitting");
    setMessage("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const payload = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      company: String(data.get("company") ?? ""),
      agentType: String(data.get("agentType") ?? ""),
      spendRange: String(data.get("traceFormat") ?? ""),
      traceText: String(data.get("traceText") ?? ""),
      confirmed: data.get("confirmed") === "on",
    };

    try {
      const res = await fetch("/api/submit-trace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Submission failed.");
      form.reset();
      setStatus("success");
      setMessage("Request received. OathLock will review the anonymized trace/log.");
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "Submission failed.");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
      <div className="mb-5">
        <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
          Upload / request form
        </div>
        <h2 className="mt-1 text-2xl font-bold">Request audit</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          This submits your pasted anonymized trace/log to OathLock. Do not include secrets, API
          keys, customer PII, cookies, or unredacted production logs.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name" name="name" required />
        <Field label="Email" name="email" type="email" required />
        <Field label="Company / project" name="company" />
        <Field label="Agent framework" name="agentType" placeholder="LangGraph, CrewAI, custom, coding agent..." />
      </div>

      <label className="mt-3 block">
        <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
          Trace/log format
        </span>
        <select
          name="traceFormat"
          className="w-full border border-[#222] bg-[#111] px-3 py-2.5 text-sm text-white focus:border-lime/40 focus:outline-none"
          defaultValue={formatOptions[0]}
        >
          {formatOptions.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </label>

      <label className="mt-3 block">
        <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
          Anonymized trace/log
        </span>
        <textarea
          name="traceText"
          required
          className="h-56 w-full resize-y border border-[#222] bg-[#111] p-4 font-mono text-sm text-white placeholder:text-muted focus:border-lime/40 focus:outline-none"
          placeholder="Paste anonymized JSON, spans, tool-call logs, or CSV excerpt here..."
        />
      </label>

      <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted">
        <input name="confirmed" type="checkbox" required className="mt-0.5" />
        <span>
          I confirm this submission is anonymized and contains no secrets, API keys, customer PII,
          cookies, or unredacted production logs.
        </span>
      </label>

      <button
        type="submit"
        disabled={status === "submitting"}
        className="mt-5 inline-flex rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {status === "submitting" ? "Submitting..." : "Request audit"}
      </button>

      {message ? (
        <div
          className={`mt-4 border p-3 text-sm ${
            status === "success"
              ? "border-lime/35 bg-lime/5 text-lime"
              : "border-red/35 bg-red/5 text-red"
          }`}
        >
          {message}
        </div>
      ) : null}
    </form>
  );
}

function Field({
  label,
  name,
  type = "text",
  placeholder,
  required,
}: {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
        {label}
      </span>
      <input
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        className="w-full border border-[#222] bg-[#111] px-3 py-2.5 text-sm text-white placeholder:text-muted focus:border-lime/40 focus:outline-none"
      />
    </label>
  );
}
