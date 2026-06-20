import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const wastedSteps = ["step-4", "step-5", "step-6", "step-7"];

export default function SampleReport() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <div className="mb-6">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Sample Report
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-1">Leak Report</h1>
          <p className="text-muted text-sm">
            Synthetic benchmark trace. Not customer data. Numbers match the local CLI output.
          </p>
        </div>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Run Summary
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Stat label="Run cost" value="$1.42" />
            <Stat label="Fixed run cost" value="$0.74" />
            <Stat label="Total cost delta" value="$0.68" />
            <Stat label="Detected repeated-context waste" value="$0.18" tone="red" />
            <Stat label="Unattributed delta" value="$0.50" tone="muted" />
            <Stat label="Detection method" value="block_id_and_similarity" mono />
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-red" />
            Finding: Repeated Context
          </div>
          <div className="bg-red/5 border border-red/20 rounded-lg p-4 mb-4">
            <div className="text-xs text-muted space-y-2 leading-relaxed font-mono">
              <div><span className="text-white">Repeated block:</span> 18,420 tokens</div>
              <div><span className="text-white">Occurrences:</span> 5</div>
              <div><span className="text-white">Wasted occurrences:</span> 4</div>
              <div><span className="text-white">First occurrence:</span> step-3</div>
              <div><span className="text-white">Wasted steps:</span> {wastedSteps.join(", ")}</div>
              <div><span className="text-white">Detection method:</span> block_id_and_similarity</div>
              <div><span className="text-white">Confidence:</span> high</div>
              <div><span className="text-white">Detected waste:</span> <span className="text-red">$0.18</span></div>
            </div>
          </div>

          <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-xs text-muted leading-relaxed">
            <span className="text-white font-semibold">Cost attribution caveat. </span>
            RunLeak&apos;s repeated-context detector explains $0.18 of the cost difference in this
            synthetic trace. The remaining $0.50 comes from broader changes in the fixed run,
            including fewer model calls, fewer tool calls, and lower total input tokens. This
            report does not claim repeated context caused the full $0.68 reduction.
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Prevention Plan
          </div>
          <div className="space-y-4 text-sm">
            <div>
              <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                What to stop
              </div>
              <p className="text-muted leading-relaxed">
                Do not pass the full 18,420-token context block after the first use.
              </p>
            </div>
            <div>
              <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                What to do instead
              </div>
              <p className="text-muted leading-relaxed">
                Summarize or cache the document once, then pass a short summary or reference ID
                into later calls.
              </p>
            </div>
            <div>
              <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                Agent policy
              </div>
              <p className="text-muted leading-relaxed">
                Before making a model call, check whether the required context block has already
                been summarized or cached. If yes, pass the cached summary or reference ID instead
                of the full context. Only resend full context when exact source text is required.
              </p>
            </div>
            <div>
              <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                Middleware rule
              </div>
              <p className="text-muted leading-relaxed">
                If a prompt block above 3,000 tokens repeats after first occurrence, warn, block,
                or replace it with a cached reference.
              </p>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-3 text-xs text-muted">
              This prevention plan is advisory. RunLeak does not automatically modify production
              agents yet.
            </div>
          </div>
        </section>

        <div className="text-center pt-4">
          <p className="text-muted text-sm mb-5">
            Send one redacted trace for a private RunLeak audit.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/clinic"
              className="bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors inline-flex items-center gap-2"
            >
              Get a private trace audit
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </Link>
            <Link
              href="/leaks"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              View leak taxonomy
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
  tone?: "red" | "muted";
  mono?: boolean;
}) {
  const color = tone === "red" ? "text-red" : tone === "muted" ? "text-muted" : "text-white";
  return (
    <div className="bg-[#111] border border-[#222] rounded-lg p-4">
      <div className="text-[11px] text-muted mb-1 font-mono">{label}</div>
      <div className={`${mono ? "text-sm font-mono" : "text-xl font-bold"} ${color}`}>{value}</div>
    </div>
  );
}
