import { readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import AdvisoryPolicyPanel from "@/components/AdvisoryPolicyPanel";
import { createAdvisoryPolicyReport } from "@/lib/advisory-policy-check";
import LiveGeminiProofCard from "@/components/LiveGeminiProofCard";

export const metadata: Metadata = {
  title: "Live Gemini Trace Report",
  description:
    "One local Gemini live smoke test recorded explicit provider usage into the legacy recorded-session schema and normalized it into exact model calls and token count.",
};

// --- Read the real, sanitized artifacts at build time (no live call). ---
// These files were produced by the opt-in live smoke test (Test 019C/019D) and
// contain summaries + explicit usage only — no API keys, no raw prompt, no raw
// response body. See docs/proof/test-019d-gemini-live-run/.
type RecordedModelCall = {
  id: string;
  provider?: string;
  model?: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  latencyMs: number | null;
  promptSummary?: string;
  outputSummary?: string;
  success?: boolean;
};
type Recorded = {
  schemaVersion: string;
  runName: string;
  objective: string;
  source: string;
  modelCalls: RecordedModelCall[];
  notes: string[];
};
type Normalized = {
  run_name: string;
  objective: string;
  exact_model_calls: number;
  exact_token_count: number | null;
  exact_cost_usd: number | null;
  exact_energy_wh: number | null;
  limitations: string[];
};

function readJson<T>(relPath: string): T {
  return JSON.parse(
    readFileSync(path.join(process.cwd(), relPath), "utf8"),
  ) as T;
}

const recorded = readJson<Recorded>(
  "examples/gemini-live-smoke.recorded.example.json",
);
const normalized = readJson<Normalized>(
  "examples/gemini-live-smoke.normalized.example.json",
);

const call = recorded.modelCalls[0];

// Deterministic advisory policy report over the real Gemini normalized trace.
// No waste findings exist, so none are invented; cost warns, energy passes.
const policyReport = createAdvisoryPolicyReport({
  normalizedTrace: normalized,
  findings: [],
  preventionRules: [],
});

const fmt = (v: number | null | undefined): string =>
  v === null || v === undefined ? "unknown / null" : String(v);

// Compact, safe normalized-trace preview (no secrets, no raw bodies).
const normalizedPreview = {
  run_name: normalized.run_name,
  objective: normalized.objective,
  exact_model_calls: normalized.exact_model_calls,
  exact_token_count: normalized.exact_token_count,
  exact_cost_usd: normalized.exact_cost_usd,
  exact_energy_wh: normalized.exact_energy_wh,
  limitations: normalized.limitations,
};

// Recorded-session preview — safe fields only. No raw response content.
const recordedPreview = {
  schemaVersion: recorded.schemaVersion,
  source: recorded.source,
  provider: call?.provider ?? null,
  model: call?.model ?? null,
  success: call?.success ?? null,
  usage: {
    inputTokens: call?.inputTokens ?? null,
    outputTokens: call?.outputTokens ?? null,
    totalTokens: call?.totalTokens ?? null,
    costUsd: call?.costUsd ?? null,
  },
  promptSummary: call?.promptSummary ?? null,
  outputSummary: call?.outputSummary ?? null,
  notes: recorded.notes,
};

export default function LiveGeminiReport() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Live Trace Proof
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            First real provider response into OathLock
          </h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            1 Gemini call → recorded trace → normalized ledger → advisory policy check. Exact model
            calls and tokens were measured; cost and energy stay unknown because they were not
            measured or explicitly supplied.
          </p>
        </div>

        {/* Screenshot-friendly proof card */}
        <div className="mb-8">
          <LiveGeminiProofCard
            model={call?.model ?? "gemini-2.5-flash-lite"}
            modelCalls={`${fmt(normalized.exact_model_calls)} measured`}
            tokens={`${fmt(normalized.exact_token_count)} measured`}
          />
        </div>

        {/* 1. Proof header */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="w-2 h-2 rounded-full bg-lime" />
              Proof header
            </div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-lime border border-lime/40 rounded px-2.5 py-1">
              Unknown stays unknown
            </span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Stat label="Provider" value="Google Gemini" />
            <Stat label="Model" value={call?.model ?? "gemini-2.5-flash-lite"} mono />
            <Stat label="Model calls" value={`${fmt(normalized.exact_model_calls)} measured`} tone="lime" />
            <Stat label="Tokens" value={`${fmt(normalized.exact_token_count)} measured`} tone="lime" />
            <Stat label="Cost" value="unknown" tone="muted" />
            <Stat label="Energy" value="unknown" tone="muted" />
            <Stat label="Raw prompt stored" value="no" />
            <Stat label="API key stored" value="no" />
            <Stat label="Production validation" value="no" tone="muted" />
          </div>
        </section>

        {/* 2. Proof flow visual */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Proof flow
          </div>
          <ol className="space-y-2">
            {[
              ["Live provider response", "Gemini returned explicit usage metadata."],
              ["Recorded session", "OathLock stored safe summaries and usage fields."],
              ["Normalized ledger", "Exact calls/tokens were preserved."],
              ["Proof package", "Allowed/forbidden claims were attached."],
              ["Advisory policy", "Unknown cost/energy stayed honest."],
              ["CI gate dry-run", "Warnings remained non-blocking."],
            ].map(([step, desc], i, arr) => (
              <li key={step} className="bg-[#111] border border-[#222] rounded-lg p-3 flex gap-3 items-start">
                <span className="text-[11px] font-mono text-lime shrink-0 mt-0.5">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <div className="text-sm font-medium flex items-center gap-2">
                    {step}
                    {i < arr.length - 1 && <span className="text-muted text-xs">→</span>}
                  </div>
                  <p className="text-xs text-muted leading-relaxed mt-0.5">{desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* 2. Exact usage ledger */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Exact usage ledger
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Stat label="exact_model_calls" value={fmt(normalized.exact_model_calls)} mono />
            <Stat label="exact_token_count" value={fmt(normalized.exact_token_count)} mono />
            <Stat label="inputTokens" value={fmt(call?.inputTokens)} mono />
            <Stat label="outputTokens" value={fmt(call?.outputTokens)} mono />
            <Stat label="exact_cost_usd" value={fmt(normalized.exact_cost_usd)} mono tone="muted" />
            <Stat label="exact_energy_wh" value={fmt(normalized.exact_energy_wh)} mono tone="muted" />
            <Stat label="latencyMs" value={fmt(call?.latencyMs)} mono />
          </div>
          <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-4 pt-3">
            Latency is captured per call but is not yet represented in the normalized schema, so it
            is shown here for transparency only and is not part of the exact ledger.
          </p>
        </section>

        {/* 3 + 4. measured vs not measured */}
        <section className="grid sm:grid-cols-2 gap-4 mb-8">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● What OathLock measured
            </div>
            <ul className="space-y-1.5 text-sm">
              {[
                "Model call count from recorded modelCalls",
                "Token count from explicit Gemini usage metadata",
                "Provider / model / success from the recorded trace",
                "No raw prompt or response body",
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
              ○ What OathLock did not measure
            </div>
            <ul className="space-y-1.5 text-sm text-muted">
              {[
                "Cost",
                "Energy",
                "Heat",
                "Production savings",
                "Customer impact",
                "All possible waste patterns",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="mt-0.5">○</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 5. Caveats / claims discipline */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-6">
          <div className="text-sm font-semibold mb-3">Caveats &amp; claims discipline</div>
          <ul className="text-xs text-muted space-y-2 leading-relaxed list-disc list-inside">
            <li>Exact token count is summed only from explicit per-call token fields.</li>
            <li>Exact cost is null unless explicit per-call costUsd is supplied.</li>
            <li>
              exact_energy_wh stays null; energy/heat remain configurable estimates, not
              recorder-measured.
            </li>
            <li>This is one local smoke test, not production validation.</li>
            <li>No customer savings are claimed.</li>
          </ul>
        </section>

        {/* 6. Normalized trace preview */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Normalized trace preview
          </div>
          <p className="text-xs text-muted mb-3">
            Compact view of{" "}
            <code className="text-white">examples/gemini-live-smoke.normalized.example.json</code>.
          </p>
          <pre className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-lg p-4 text-xs text-muted overflow-x-auto scrollbar-thin leading-relaxed">
            {JSON.stringify(normalizedPreview, null, 2)}
          </pre>
        </section>

        {/* 7. Recorded-session preview */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-3">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Recorded-session preview (safe fields only)
          </div>
          <p className="text-xs text-muted mb-3">
            Safe subset of{" "}
            <code className="text-white">examples/gemini-live-smoke.recorded.example.json</code> —
            summaries and explicit usage only. No raw response content.
          </p>
          <pre className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-lg p-4 text-xs text-muted overflow-x-auto scrollbar-thin leading-relaxed">
            {JSON.stringify(recordedPreview, null, 2)}
          </pre>
        </section>

        {/* What this proves / does not prove */}
        <section className="grid sm:grid-cols-2 gap-4 mb-8">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● What this proves
            </div>
            <ul className="space-y-1.5 text-sm">
              {[
                "OathLock can record a real provider response locally.",
                "Explicit usage metadata can become exact model-call/token fields.",
                "Unknown cost and energy remain unknown.",
                "Raw prompt/response and API key are not stored by default.",
                "The same trace can feed proof package, policy report, and dry-run gate.",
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
                "Production validation",
                "Customer savings",
                "Energy measurement",
                "Cross-provider completeness",
                "Full agent waste detection on the Gemini smoke test",
              ].map((m) => (
                <li key={m} className="flex items-start gap-2">
                  <span className="mt-0.5">○</span>
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Share this proof */}
        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-1">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Share this proof
          </div>
          <p className="text-xs text-muted mb-4 leading-relaxed">
            Copy-ready, claim-safe text. No savings, energy, or production claims.
          </p>
          <div className="space-y-3">
            {[
              "First real provider response into OathLock: 1 Gemini call, 22 measured tokens, cost unknown, energy unknown. Unknown stays unknown.",
              "AI agent infrastructure needs a custody record. Not every value should be guessed. OathLock records what was measured and keeps the rest unknown.",
              "OathLock is not another agent. It is the black box around agent runs: trace, custody ledger, findings, prevention rules, and policy checks.",
            ].map((post, i) => (
              <div key={i} className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[10px] font-mono text-muted uppercase tracking-wider mb-1.5">
                  Post {i + 1}
                </div>
                <p className="text-sm text-muted leading-relaxed">{post}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Advisory policy check */}
        <div className="mb-8">
          <AdvisoryPolicyPanel report={policyReport} />
        </div>

        {/* CI gate note */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-5">
          <div className="text-sm font-semibold mb-2">CI gate (dry-run)</div>
          <p className="text-xs text-muted leading-relaxed">
            The advisory report above can feed a local CI gate via{" "}
            <code className="text-white">npm run ci:gate</code>. The default is{" "}
            <span className="text-white">dry-run</span>: advisory warnings remain{" "}
            <span className="text-white">non-blocking</span> (exit 0). Blocking only happens in
            explicit <code className="text-white">--mode enforce</code>. See{" "}
            <code className="text-white">docs/CI_GATE_DRY_RUN.md</code>.
          </p>
        </section>

        {/* Proof package note */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-5">
          <div className="text-sm font-semibold mb-2">Proof package</div>
          <p className="text-xs text-muted leading-relaxed">
            This normalized trace can be bundled into a{" "}
            <code className="text-white">runleak.proof.v0</code> package with{" "}
            <code className="text-white">npm run proof:package</code> (see{" "}
            <code className="text-white">examples/gemini-live-smoke.proof-package.example.json</code>
            ). It has no waste findings, so its prevention-rule set is empty — the package proves
            usage capture only, not waste detection or cost savings.
          </p>
        </section>

        {/* Trace audit invite */}
        <section className="mb-8 bg-[#111] border border-[#222] rounded-xl p-5 text-center">
          <p className="text-sm text-muted">
            Want your agent run audited?{" "}
            <Link href="/trace-audit" className="text-lime hover:underline">
              Submit a redacted trace
            </Link>
            .
          </p>
        </section>

        {/* 8. CTA */}
        <div className="text-center pt-2">
          <p className="text-muted text-sm mb-5">
            Next: connect recorded traces to prevention rules.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/bench"
              className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#64131f] transition-colors"
            >
              Back to Benchmark Mode
            </Link>
            <Link
              href="/report/sample"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View sample blackbox report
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
    tone === "lime"
      ? "text-lime"
      : tone === "red"
        ? "text-red"
        : tone === "muted"
          ? "text-muted"
          : "text-white";
  return (
    <div className="bg-[#111] border border-[#222] rounded-lg p-4">
      <div className="text-[11px] text-muted mb-1 font-mono">{label}</div>
      <div className={`${mono ? "text-sm font-mono" : "text-lg font-bold"} ${color}`}>
        {value}
      </div>
    </div>
  );
}
