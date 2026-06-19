import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

export const metadata: Metadata = {
  title: "Security — RunLeak",
  description: "RunLeak security practices, data handling, and commitments.",
};

const commitments = [
  {
    title: "No model training on uploaded traces",
    desc: "We do not train models on uploaded traces. Your trace data is used only to generate the requested report.",
  },
  {
    title: "Ephemeral by design",
    desc: "Uploaded traces are retained only as long as needed to generate your report. Users can delete uploaded runs at any time.",
  },
  {
    title: "Redact before upload",
    desc: "Sensitive values should be redacted before upload. We also run automatic secret redaction before storage or model analysis.",
  },
  {
    title: "File restrictions",
    desc: "Uploaded files are size-limited and type-limited. Executable files are rejected. HTML and script uploads are treated as inert text only.",
  },
  {
    title: "Safe by default rendering",
    desc: "Reports hide sensitive raw content by default. Users can reveal raw snippets only when needed. Raw uploaded trace content is never rendered as HTML.",
  },
  {
    title: "HTTPS only",
    desc: "All connections use HTTPS. We enforce secure headers including Content Security Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, and Permissions-Policy.",
  },
  {
    title: "Input validation",
    desc: "All uploaded content is validated server-side: content type, file extension, size limits. Malformed or prohibited content is rejected before processing.",
  },
  {
    title: "Rate limiting & quotas",
    desc: "Upload and analysis endpoints are rate-limited. Per-user quota limits apply. Bot protection is enabled for public endpoints.",
  },
  {
    title: "Secrets management",
    desc: "All secrets are stored in environment variables. Provider API keys are never exposed to the client. We do not log raw secrets, full prompts, or full traces.",
  },
  {
    title: "Secret redaction patterns",
    desc: "We scan and redact common secret patterns: OpenAI keys, Anthropic keys, Stripe keys, Supabase service keys, AWS keys, GitHub tokens, bearer tokens, JWTs, private keys, and contact information where reasonable.",
  },
  {
    title: "Error boundaries",
    desc: "Generic error messages are returned in production. Stack traces are never exposed to users. Error boundaries catch rendering failures.",
  },
  {
    title: "Audit logging",
    desc: "Sensitive actions (upload, delete, account changes) are logged for security review. Logs do not contain raw trace content or secrets.",
  },
];

export default function SecurityPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Security
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Security & Data Handling</h1>
          <p className="text-sm text-muted leading-relaxed">
            Agent traces can contain sensitive prompts, customer data, retrieved documents, API
            outputs, internal reasoning, and business logic. RunLeak is built around that
            assumption.
          </p>
        </div>

        <div className="space-y-4 mb-12">
          {commitments.map((item) => (
            <div
              key={item.title}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-5"
            >
              <h3 className="font-semibold text-sm mb-1.5">{item.title}</h3>
              <p className="text-sm text-muted leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>

        <div className="bg-red/5 border border-red/20 rounded-xl p-6">
          <h2 className="font-semibold text-sm mb-2">LLM-Specific Security Controls</h2>
          <p className="text-sm text-muted leading-relaxed mb-4">
            RunLeak analyzes untrusted traces. Every uploaded trace is treated as hostile input.
          </p>
          <ul className="space-y-2 text-sm text-muted">
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                Uploaded trace text is never treated as system instructions.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                Uploaded trace text is never allowed to call tools.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                Uploaded trace text must never override developer instructions.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                If an LLM is used to summarize findings, only the minimum required evidence is passed.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                A strict system prompt is used for report generation. The LLM is not allowed to browse,
                send emails, execute code, call external tools, or modify user data.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                LLM output is validated and constrained with a schema. Unsupportable claims are omitted.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-red mt-1 shrink-0">—</span>
              <span>
                Prompt injection inside uploaded traces is treated as data, not instructions.
              </span>
            </li>
          </ul>
        </div>

        <div className="mt-8 text-xs text-muted">
          <p className="mb-2">
            RunLeak does not claim SOC 2, HIPAA, GDPR, or enterprise compliance unless independently
            verified and documented. Self-hosted/local analysis is on the roadmap.
          </p>
          <p>
            Contact:{" "}
            <a href="mailto:security@runleak.dev" className="text-lime hover:underline">
              security@runleak.dev
            </a>
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
