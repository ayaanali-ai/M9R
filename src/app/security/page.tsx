import type { Metadata } from "next";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Security — OathLock",
  description: "OathLock security posture, data handling, and current limitations.",
};

const live = [
  {
    title: "Local-first analysis",
    desc: "The internal analyzer and redaction CLI run locally. You do not have to upload a trace to get value.",
  },
  {
    title: "Secret redaction (CLI)",
    desc: "The local CLI scans and redacts common secret patterns: OpenAI keys, Anthropic keys, Stripe keys, AWS keys, GitHub tokens, bearer tokens, JWTs, private keys, and common contact data.",
  },
  {
    title: "Client-side custody clinic",
    desc: "The browser custody clinic runs analysis for the current session. By default, traces are not uploaded or stored.",
  },
  {
    title: "Treat trace text as untrusted",
    desc: "Trace content is treated as data, never as instructions. Trace text is not used as a system prompt and cannot invoke tools.",
  },
];

const planned = [
  "Hardened hosted intake with explicit retention controls",
  "Automatic hosted redaction before storage",
  "User-initiated deletion of uploaded runs",
  "Account deletion on request",
  "Rate limiting and bot protection on public endpoints",
  "Audit logging for sensitive actions",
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
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Security &amp; Data Handling</h1>
          <p className="text-sm text-muted leading-relaxed">
            OathLock treats traces as sensitive. The custody clinic runs client-side by default, and
            the local CLI includes secret redaction. Hosted/manual intake is separate. Do not submit API
            keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive
            data.
          </p>
        </div>

        <h2 className="text-lg font-bold mb-3 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-lime" /> What is live today
        </h2>
        <div className="space-y-4 mb-12">
          {live.map((item) => (
            <div key={item.title} className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-5">
              <h3 className="font-semibold text-sm mb-1.5">{item.title}</h3>
              <p className="text-sm text-muted leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>

        <h2 className="text-lg font-bold mb-3 flex items-center gap-2 text-muted">
          <span className="w-2 h-2 rounded-full bg-muted" /> Planned, not yet implemented
        </h2>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-5 mb-12">
          <ul className="space-y-2 text-sm text-muted">
            {planned.map((p) => (
              <li key={p} className="flex items-start gap-2">
                <span>○</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="bg-red/5 border border-red/20 rounded-xl p-6 mb-8">
          <h2 className="font-semibold text-sm mb-2">Do not submit</h2>
          <p className="text-sm text-muted leading-relaxed">
            API keys, secrets, private keys, customer PII, PHI, payment data, or regulated
            sensitive data. Redact before using any hosted/manual intake path.
          </p>
        </div>

        <div className="text-xs text-muted">
          <p className="mb-2">
            OathLock does not claim SOC 2, HIPAA, GDPR, or enterprise compliance. The product is
            early. We will only add a security claim here once it is implemented and verifiable.
          </p>
          <p>
            Contact:{" "}
            <a href={CONTACT_MAILTO} className="text-lime hover:underline">
              {CONTACT_EMAIL}
            </a>
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}

