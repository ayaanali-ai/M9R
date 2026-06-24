"use client";

import { useEffect, useState } from "react";

const REF_STORAGE_KEY = "oathlock_ref";

// Option sets for the intake selects. Values are sent verbatim to the API.
const SYSTEM_TYPES = [
  "Coding agent",
  "Research agent",
  "Customer support agent",
  "Workflow automation agent",
  "Internal enterprise agent",
  "Other",
];

const TRACE_FORMATS = [
  "OathLock JSON",
  "LangSmith export",
  "OpenTelemetry / GenAI spans",
  "Claude Code-style transcript",
  "Raw logs",
  "Not sure",
];

const PAINS = [
  "High token cost",
  "Failed / repeated agent runs",
  "Hallucinated work",
  "Retry loops",
  "Bloated tool output",
  "Unclear failure cause",
  "Other",
];

const SPEND_RANGES = ["Under $100", "$100–$1k", "$1k–$10k", "$10k+", "Unknown"];

const TIERS = [
  "Early manual audit: $49–$149",
  "Startup forensic audit: $300–$750",
  "Future team subscription interest: $99–$499/month",
];

const CONSENT_TEXT =
  "I confirm I have permission to submit this trace/log context for review and will remove " +
  "secrets, private keys, passwords, protected health information, and customer-sensitive data " +
  "before submitting.";

type Field =
  | "name"
  | "email"
  | "company"
  | "role"
  | "systemType"
  | "traceFormat"
  | "pain"
  | "spend"
  | "tier"
  | "consent";

type FormValues = {
  name: string;
  email: string;
  company: string;
  role: string;
  systemType: string;
  traceFormat: string;
  pain: string;
  spend: string;
  tier: string;
  message: string;
  excerpt: string;
  consent: boolean;
};

const EMPTY: FormValues = {
  name: "",
  email: "",
  company: "",
  role: "",
  systemType: "",
  traceFormat: "",
  pain: "",
  spend: "",
  tier: "",
  message: "",
  excerpt: "",
  consent: false,
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EXCERPT = 8000;

function validate(v: FormValues): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (!v.name.trim()) e.name = "Name is required.";
  if (!v.email.trim()) e.email = "Work email is required.";
  else if (!EMAIL_RE.test(v.email.trim())) e.email = "Enter a valid email address.";
  if (!v.company.trim()) e.company = "Company or project name is required.";
  if (!v.role.trim()) e.role = "Role is required.";
  if (!v.systemType) e.systemType = "Select the kind of AI system you run.";
  if (!v.traceFormat) e.traceFormat = "Select a trace format.";
  if (!v.pain) e.pain = "Select your main pain.";
  if (!v.spend) e.spend = "Select an estimated monthly spend.";
  if (!v.tier) e.tier = "Select a desired audit tier.";
  if (!v.consent) e.consent = "You must confirm permission and redaction.";
  return e;
}

export default function AuditRequestForm() {
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [serverError, setServerError] = useState("");
  const [ref, setRef] = useState("");

  // Capture a referral code from ?ref= and persist it so it survives the visit.
  useEffect(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("ref");
      const code = (fromUrl || localStorage.getItem(REF_STORAGE_KEY) || "")
        .trim()
        .toUpperCase();
      if (code) {
        // Referral code can only be read from window after mount (the form is
        // SSR'd), so setting state in this effect is intentional.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setRef(code);
        if (fromUrl) localStorage.setItem(REF_STORAGE_KEY, code);
      }
    } catch {
      // window/localStorage unavailable — referral capture is optional.
    }
  }, []);

  function set<K extends keyof FormValues>(key: K, val: FormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: val }));
    if (key in errors) setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError("");
    const fieldErrors = validate(values);
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      setStatus("error");
      return;
    }

    setStatus("submitting");
    try {
      const res = await fetch("/api/submit-trace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name,
          email: values.email,
          company: values.company,
          role: values.role,
          systemType: values.systemType,
          traceFormat: values.traceFormat,
          pain: values.pain,
          spend: values.spend,
          tier: values.tier,
          message: values.message,
          excerpt: values.excerpt,
          consent: values.consent,
          ref,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Submission failed.");
      setStatus("success");
      setValues(EMPTY);
    } catch (err) {
      setStatus("error");
      setServerError(err instanceof Error ? err.message : "Submission failed.");
    }
  }

  if (status === "success") {
    return (
      <div className="border border-lime/35 bg-lime/5 p-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
          Request received
        </div>
        <h2 className="mt-2 text-xl font-bold text-white">Audit request received.</h2>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Next step: send a redacted trace or sanitized export. OathLock will review whether the run
          is suitable for a Blackbox Report.
        </p>
        <button
          onClick={() => setStatus("idle")}
          className="mt-4 text-xs text-lime hover:underline"
        >
          Submit another request →
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
      <div className="mb-5">
        <div className="font-mono text-[11px] uppercase tracking-wider text-lime">
          Audit intake
        </div>
        <h2 className="mt-1 text-2xl font-bold">Request audit</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Tell us about your agent and pick a tier. This starts a manual review — you do not upload a
          full trace here.
        </p>
      </div>

      {ref && (
        <div className="mb-4 border border-lime/35 bg-lime/5 p-3 text-xs leading-relaxed text-muted">
          <span className="font-mono uppercase tracking-wider text-lime">Referred</span> — your
          submission will count toward your referrer&apos;s free Blackbox Report.
        </div>
      )}

      {/* Do-not-upload-secrets warning */}
      <div className="mb-5 border border-amber-500/30 bg-amber-500/5 p-3">
        <div className="font-mono text-[10px] uppercase tracking-wider text-amber-400">
          Do not upload secrets
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          Never paste API keys, private keys, passwords, PHI, or customer-sensitive data. Only paste
          a short, sanitized excerpt if you want to. Full trace sharing for paid review happens after
          we make contact.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Text label="Name" value={values.name} onChange={(v) => set("name", v)} error={errors.name} />
        <Text
          label="Work email"
          type="email"
          value={values.email}
          onChange={(v) => set("email", v)}
          error={errors.email}
        />
        <Text
          label="Company or project"
          value={values.company}
          onChange={(v) => set("company", v)}
          error={errors.company}
        />
        <Text
          label="Role"
          value={values.role}
          onChange={(v) => set("role", v)}
          placeholder="Founder, eng lead, ML eng…"
          error={errors.role}
        />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Select
          label="AI system you run"
          value={values.systemType}
          onChange={(v) => set("systemType", v)}
          options={SYSTEM_TYPES}
          error={errors.systemType}
        />
        <Select
          label="Trace format"
          value={values.traceFormat}
          onChange={(v) => set("traceFormat", v)}
          options={TRACE_FORMATS}
          error={errors.traceFormat}
        />
        <Select
          label="Main pain"
          value={values.pain}
          onChange={(v) => set("pain", v)}
          options={PAINS}
          error={errors.pain}
        />
        <Select
          label="Estimated monthly AI-agent spend"
          value={values.spend}
          onChange={(v) => set("spend", v)}
          options={SPEND_RANGES}
          error={errors.spend}
        />
      </div>

      <div className="mt-3">
        <Select
          label="Desired audit tier"
          value={values.tier}
          onChange={(v) => set("tier", v)}
          options={TIERS}
          error={errors.tier}
        />
      </div>

      <label className="mt-3 block">
        <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
          Optional message
        </span>
        <textarea
          value={values.message}
          onChange={(e) => set("message", e.target.value)}
          className="h-20 w-full resize-y border border-[#222] bg-[#111] p-3 text-sm text-white placeholder:text-muted focus:border-lime/40 focus:outline-none"
          placeholder="Anything else about the run, the failure, or what you want reviewed."
        />
      </label>

      <label className="mt-3 block">
        <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
          Optional sanitized trace excerpt
        </span>
        <textarea
          value={values.excerpt}
          onChange={(e) => set("excerpt", e.target.value.slice(0, MAX_EXCERPT))}
          className="h-32 w-full resize-y border border-[#222] bg-[#111] p-3 font-mono text-xs text-white placeholder:text-muted focus:border-lime/40 focus:outline-none"
          placeholder="Optional: paste a short, redacted excerpt or a plain-language summary. No secrets."
        />
        <span className="mt-1 block text-right font-mono text-[10px] text-muted">
          {values.excerpt.length}/{MAX_EXCERPT}
        </span>
      </label>

      <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted">
        <input
          type="checkbox"
          checked={values.consent}
          onChange={(e) => set("consent", e.target.checked)}
          className="mt-0.5"
        />
        <span>{CONSENT_TEXT}</span>
      </label>
      {errors.consent && <p className="mt-1 text-[11px] text-red">{errors.consent}</p>}

      <button
        type="submit"
        disabled={status === "submitting"}
        className="mt-5 inline-flex rounded-md bg-lime px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {status === "submitting" ? "Submitting…" : "Request audit"}
      </button>

      {status === "error" && (serverError || Object.keys(errors).length > 0) && (
        <div className="mt-4 border border-red/35 bg-red/5 p-3 text-sm text-red">
          {serverError || "Please fix the highlighted fields above."}
        </div>
      )}
    </form>
  );
}

function Text({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  error?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
        {label}
      </span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className={`w-full border bg-[#111] px-3 py-2.5 text-sm text-white placeholder:text-muted focus:outline-none ${
          error ? "border-red/50 focus:border-red/60" : "border-[#222] focus:border-lime/40"
        }`}
      />
      {error && <span className="mt-1 block text-[11px] text-red">{error}</span>}
    </label>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
  error?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-wider text-muted">
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className={`w-full border bg-[#111] px-3 py-2.5 text-sm focus:outline-none ${
          value ? "text-white" : "text-muted"
        } ${error ? "border-red/50 focus:border-red/60" : "border-[#222] focus:border-lime/40"}`}
      >
        <option value="">Select…</option>
        {options.map((o) => (
          <option key={o} value={o} className="text-white">
            {o}
          </option>
        ))}
      </select>
      {error && <span className="mt-1 block text-[11px] text-red">{error}</span>}
    </label>
  );
}
