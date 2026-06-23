import { readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

export const metadata: Metadata = {
  title: "Sample Trace Audit Report",
  description:
    "What an OathLock chain-of-custody audit returns: a synthetic redacted OpenCode-style run to ledger, findings, prevention rules, advisory policy, and CI dry-run.",
};

const DIR = "examples/sample-traces";
function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(path.join(process.cwd(), DIR, name), "utf8")) as T;
}

type Normalized = {
  run_name: string;
  objective: string;
  build_result: string | null;
  lint_result: string | null;
  exact_model_calls: number | null;
  exact_token_count: number | null;
  exact_cost_usd: number | null;
  exact_energy_wh: number | null;
  known_errors: string[];
  correction_loops: string;
};
type Finding = {
  type: string;
  severity: string;
  confidence?: string;
  summary: string;
  evidence: string[];
  preventionPlan?: string[];
};
type PreventionRule = {
  id: string;
  leakType?: string;
  cause?: string;
  fixNow?: string;
  promptFix?: string;
  policyRule?: string;
  limitations?: string[];
};
type PolicyCheck = { id: string; title: string; status: string; severity: string; reason: string };
type PolicyReport = {
  overallStatus: string;
  summary: { pass: number; warn: number; fail: number };
  checks: PolicyCheck[];
};
type CIGate = {
  mode: string;
  threshold: string;
  wouldBlock: boolean;
  exitCode: number;
  reason: string;
};

const normalized = readJson<Normalized>("opencode-audit.normalized.example.json");
const findingsDoc = readJson<{ findings: Finding[] }>("opencode-audit.findings.example.json");
const findings = findingsDoc.findings ?? [];
const rulesDoc = readJson<{ preventionRules: PreventionRule[] }>(
  "opencode-audit.prevention-rules.example.json",
);
const preventionRules = rulesDoc.preventionRules ?? [];
const policyReport = readJson<PolicyReport>("opencode-audit.policy-report.example.json");
const ciGate = readJson<CIGate>("opencode-audit.ci-gate.example.json");

const fmt = (v: number | null) => (v === null ? "unknown / null" : String(v));

const STATUS_STYLE: Record<string, string> = {
  pass: "border-lime/40 text-lime",
  warn: "border-orange-500/40 text-orange-400",
  fail: "border-red/40 text-red",
};
const SEV_STYLE: Record<string, string> = {
  high: "border-red/40 text-red",
  medium: "border-orange-500/40 text-orange-400",
  low: "border-[#2a2a2a] text-muted",
};

export default function SampleTraceAuditReport() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Sample Audit Report
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            What an OathLock chain-of-custody audit returns
          </h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Synthetic redacted OpenCode-style run → ledger → findings → prevention rules → advisory
            policy → CI dry-run.
          </p>
        </div>

        {/* 1. Report status header */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Report status
            </div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-orange-400 border border-orange-500/40 rounded px-2.5 py-1">
              Synthetic
            </span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Stat label="Source" value="Synthetic OpenCode-style log" />
            <Stat label="Audit type" value="sample / synthetic" />
            <Stat label="Customer data" value="no" />
            <Stat label="Production validation" value="no" tone="muted" />
            <Stat label="Exact tokens" value="unknown" tone="muted" />
            <Stat label="Exact cost" value="unknown" tone="muted" />
            <Stat label="Energy" value="unknown" tone="muted" />
          </div>
        </section>

        {/* 2. Normalized ledger */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Normalized ledger
          </div>
          <p className="text-sm mb-1">
            <span className="text-muted">Run:</span> {normalized.run_name}
          </p>
          <p className="text-sm text-muted mb-4">{normalized.objective}</p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Stat label="build_result" value={normalized.build_result ?? "null"} tone={normalized.build_result === "fail" ? "red" : undefined} mono />
            <Stat label="lint_result" value={normalized.lint_result ?? "null"} mono />
            <Stat label="correction_loops" value={normalized.correction_loops} mono />
            <Stat label="exact_model_calls" value={fmt(normalized.exact_model_calls)} mono tone="muted" />
            <Stat label="exact_token_count" value={fmt(normalized.exact_token_count)} mono tone="muted" />
            <Stat label="exact_cost_usd" value={fmt(normalized.exact_cost_usd)} mono tone="muted" />
            <Stat label="exact_energy_wh" value={fmt(normalized.exact_energy_wh)} mono tone="muted" />
          </div>
          {normalized.known_errors.length > 0 && (
            <div className="mt-4 pt-3 border-t border-[#1a1a1a]">
              <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                Known errors
              </div>
              <ul className="list-disc list-inside text-xs text-muted space-y-0.5">
                {normalized.known_errors.map((e, i) => (
                  <li key={i} className="font-mono">{e}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* 3. Waste findings */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Waste findings ({findings.length})
          </div>
          <div className="space-y-3">
            {findings.map((f, i) => (
              <div key={i} className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <span className="text-sm font-semibold font-mono">{f.type}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 ${SEV_STYLE[f.severity] ?? SEV_STYLE.low}`}>
                      {f.severity}
                    </span>
                    {f.confidence && (
                      <span className="text-[10px] font-mono text-muted">conf: {f.confidence}</span>
                    )}
                  </span>
                </div>
                <p className="text-sm text-muted leading-relaxed mb-2">{f.summary}</p>
                {f.evidence.length > 0 && (
                  <ul className="list-disc list-inside text-[11px] text-muted font-mono space-y-0.5">
                    {f.evidence.map((e, j) => (
                      <li key={j}>{e}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 4. Prevention rules */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Prevention rules ({preventionRules.length})
          </div>
          <div className="space-y-3">
            {preventionRules.map((r) => (
              <div key={r.id} className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-sm font-semibold font-mono mb-2">{r.leakType ?? r.id}</div>
                {r.cause && <KV label="Cause" value={r.cause} />}
                {r.fixNow && <KV label="Fix now" value={r.fixNow} />}
                {r.promptFix && <KV label="Prompt fix" value={r.promptFix} />}
                {r.policyRule && <KV label="Policy rule" value={r.policyRule} />}
                {r.limitations && r.limitations.length > 0 && (
                  <KV label="Limitation" value={r.limitations[0]} />
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 5. Advisory policy */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Advisory policy
            </div>
            <span className={`text-[11px] font-mono uppercase tracking-wider border rounded px-2 py-0.5 ${STATUS_STYLE[policyReport.overallStatus] ?? STATUS_STYLE.warn}`}>
              {policyReport.overallStatus}
            </span>
          </div>
          <div className="flex flex-wrap gap-3 mb-4 text-sm">
            <Count label="pass" value={policyReport.summary.pass} status="pass" />
            <Count label="warn" value={policyReport.summary.warn} status="warn" />
            <Count label="fail" value={policyReport.summary.fail} status="fail" />
          </div>
          <div className="space-y-2">
            {policyReport.checks.map((c) => (
              <div key={c.id} className="flex items-start justify-between gap-3 bg-[#111] border border-[#222] rounded-lg p-3">
                <div>
                  <div className="text-sm font-medium">{c.title}</div>
                  <p className="text-xs text-muted leading-relaxed mt-0.5">{c.reason}</p>
                </div>
                <span className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 shrink-0 ${STATUS_STYLE[c.status] ?? STATUS_STYLE.warn}`}>
                  {c.status}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 6. CI dry-run */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
            <span className="w-2 h-2 rounded-full bg-lime" />
            CI dry-run
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
            <Stat label="mode" value={ciGate.mode} mono />
            <Stat label="threshold" value={ciGate.threshold} mono />
            <Stat label="wouldBlock" value={String(ciGate.wouldBlock)} mono tone={ciGate.wouldBlock ? "red" : "lime"} />
            <Stat label="exitCode" value={String(ciGate.exitCode)} mono tone="lime" />
          </div>
          <p className="text-xs text-muted leading-relaxed">{ciGate.reason}</p>
        </section>

        {/* 7. Proves / does not prove */}
        <section className="grid sm:grid-cols-2 gap-4 mb-8">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● What this proves
            </div>
            <ul className="space-y-1.5 text-sm">
              {[
                "OathLock can turn a redacted synthetic trace into findings and prevention rules.",
                "Missing usage remains unknown.",
                "Advisory/CI outputs are deterministic.",
                "Users can see the shape of an audit package.",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="text-lime mt-0.5">✓</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">
              ○ What this does not prove
            </div>
            <ul className="space-y-1.5 text-sm text-muted">
              {[
                "Customer savings",
                "Production validation",
                "Energy measurement",
                "Real OpenCode integration",
                "Complete waste detection",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="mt-0.5">○</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 8. CTA */}
        <div className="text-center pt-2">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/trace-audit"
              className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
            >
              Submit your redacted trace
            </Link>
            <Link
              href="/sample-traces"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View sample traces
            </Link>
            <Link
              href="/evidence"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View evidence gallery
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  mono,
}: {
  label: string;
  value: string;
  tone?: "lime" | "red" | "muted";
  mono?: boolean;
}) {
  const color =
    tone === "lime" ? "text-lime" : tone === "red" ? "text-red" : tone === "muted" ? "text-muted" : "text-white";
  return (
    <div className="bg-[#111] border border-[#222] rounded-lg p-4">
      <div className="text-[11px] text-muted mb-1 font-mono">{label}</div>
      <div className={`${mono ? "text-sm font-mono" : "text-lg font-bold"} ${color}`}>{value}</div>
    </div>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2 last:mb-0">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-0.5">{label}</div>
      <p className="text-xs text-muted leading-relaxed">{value}</p>
    </div>
  );
}

function Count({ label, value, status }: { label: string; value: number; status: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-muted text-xs">{label}</span>
      <span className={`text-[11px] font-mono uppercase tracking-wider border rounded px-2 py-0.5 ${STATUS_STYLE[status]}`}>
        {value}
      </span>
    </span>
  );
}
