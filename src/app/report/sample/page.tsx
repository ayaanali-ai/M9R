import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const leakCategories = [
  { name: "Repeated Context", severity: "High", tokens: "12,450", cost: "$0.037", pct: "28%", fix: "Deduplicate system messages and tool outputs across steps" },
  { name: "Tool Output Bloat", severity: "High", tokens: "8,200", cost: "$0.025", pct: "18%", fix: "Set output size limits and truncate verbose tool returns" },
  { name: "Planning Loops", severity: "High", tokens: "7,800", cost: "$0.023", pct: "17%", fix: "Cap planning steps and detect oscillation patterns" },
  { name: "Raw File Dumps", severity: "Medium", tokens: "5,400", cost: "$0.016", pct: "12%", fix: "Replace full file reads with targeted snippets" },
  { name: "Model Overkill", severity: "Medium", tokens: "3,600", cost: "$0.011", pct: "8%", fix: "Route simple tasks to smaller models" },
  { name: "Cache Misses", severity: "Low", tokens: "2,100", cost: "$0.006", pct: "5%", fix: "Enable response caching for identical requests" },
  { name: "Retries", severity: "Low", tokens: "1,800", cost: "$0.005", pct: "4%", fix: "Implement structured error handling with backoff" },
];

const timeline = [
  { step: 1, desc: "System prompt + task init", tokens: "1,200", cost: "$0.004", leak: false },
  { step: 2, desc: "File classification (raw dump + repeated ctx)", tokens: "5,700", cost: "$0.017", leak: true, type: "Repeated Context" },
  { step: 3, desc: "Code search (cache miss)", tokens: "1,000", cost: "$0.003", leak: true, type: "Cache Misses" },
  { step: 4, desc: "Deep analysis (GPT-4o, bloated output)", tokens: "8,600", cost: "$0.026", leak: true, type: "Tool Output Bloat" },
  { step: 5, desc: "Planning loop (re-planned 3x)", tokens: "7,800", cost: "$0.023", leak: true, type: "Planning Loops" },
  { step: 6, desc: "Code review (raw dump on expensive model)", tokens: "10,200", cost: "$0.031", leak: true, type: "Raw File Dumps" },
  { step: 7, desc: "Classification retry after timeout", tokens: "1,500", cost: "$0.005", leak: true, type: "Retries" },
  { step: 8, desc: "Final summary", tokens: "800", cost: "$0.002", leak: false },
];

function SevBadge({ sev }: { sev: string }) {
  const c = sev === "High"
    ? "bg-red/10 text-red border-red/30"
    : sev === "Medium"
    ? "bg-yellow-900/20 text-yellow-400 border-yellow-400/30"
    : "bg-zinc-800/50 text-muted border-zinc-700";
  return <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${c}`}>{sev.toLowerCase()}</span>;
}

export default function SampleReport() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <div className="mb-6">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Sample Leak Report
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-1">Leak Report</h1>
          <p className="text-muted text-sm">Demo report using synthetic trace data. Not a real customer run.</p>
        </div>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Run Summary
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Run Cost</div>
              <div className="text-xl font-bold">$1.42</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Estimated Waste</div>
              <div className="text-xl font-bold text-red">$0.83</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Leak Score</div>
              <div className="text-xl font-bold text-red">78/100</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Est. Savings Range</div>
              <div className="text-xl font-bold text-green">$0.74–$0.88</div>
            </div>
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-red" />
            Critical Leak: Repeated Context Across Model Calls
          </div>
          <div className="bg-red/5 border border-red/20 rounded-lg p-4 mb-4">
            <div className="text-xs text-muted space-y-2 leading-relaxed">
              <p>
                <span className="text-white font-mono">Evidence:</span> Steps 4, 5, 6, and 7 shared 91% prompt similarity.
                The same 18,420-token context block was passed four times.
              </p>
              <p>
                <span className="text-white font-mono">Impact:</span> Repeated context accounted for an estimated <span className="text-red">$0.51</span> of total run cost.
              </p>
              <p>
                <span className="text-white font-mono">Fix:</span> Cache the document summary after Step 3. Pass a reference ID into later steps instead of the full context block.
              </p>
              <p>
                <span className="text-white font-mono">Estimated new run cost:</span> <span className="text-green">$0.74–$0.88</span>
              </p>
            </div>
          </div>

          <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">Every Finding</div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted text-[11px] font-mono uppercase tracking-wider border-b border-[#222]">
                  <th className="text-left py-2.5 pr-3 font-normal">Leak Type</th>
                  <th className="text-left py-2.5 pr-3 font-normal">Severity</th>
                  <th className="text-left py-2.5 pr-3 font-normal">Affected Steps</th>
                  <th className="text-right py-2.5 pr-3 font-normal">Wasted Cost</th>
                  <th className="text-left py-2.5 pr-3 font-normal">Confidence</th>
                  <th className="text-right py-2.5 font-normal">Savings Range</th>
                </tr>
              </thead>
              <tbody>
                {leakCategories.map((cat) => (
                  <tr key={cat.name} className="border-b border-[#1a1a1a]/60">
                    <td className="py-3 pr-3 font-mono text-xs text-red">{cat.name}</td>
                    <td className="py-3 pr-3"><SevBadge sev={cat.severity} /></td>
                    <td className="py-3 pr-3 text-muted text-xs font-mono">Step {timeline.find(t => t.type === cat.name)?.step || "—"}</td>
                    <td className="py-3 pr-3 text-right font-mono text-xs">{cat.cost}</td>
                    <td className="py-3 pr-3 text-muted text-xs">{cat.severity === "High" ? "High" : cat.severity === "Medium" ? "Medium" : "Low"}</td>
                    <td className="py-3 text-right font-mono text-xs text-green">$0.02–$0.08</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Trace Timeline
          </div>
          <div className="space-y-0.5">
            {timeline.map((entry) => (
              <div key={entry.step} className={`flex items-center gap-3 text-xs font-mono p-2 rounded ${
                entry.leak ? "bg-red/[0.03]" : ""
              }`}>
                <span className="text-muted w-5 shrink-0 text-[10px]">#{entry.step}</span>
                {entry.leak ? (
                  <span className="text-red shrink-0" title={entry.type}>●</span>
                ) : (
                  <span className="text-muted shrink-0">○</span>
                )}
                <span className={`${entry.leak ? "text-white" : "text-muted"} flex-1`}>{entry.desc}</span>
                <span className="text-muted shrink-0">{entry.tokens}t</span>
                <span className="text-muted shrink-0 w-12 text-right">{entry.cost}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-green" />
            Fix Plan
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {leakCategories.map((cat) => (
              <div key={cat.name} className="bg-[#111] border border-[#222] rounded-lg p-3.5">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-red" />
                  <span className="font-mono text-xs text-red">{cat.name}</span>
                </div>
                <p className="text-xs text-muted leading-relaxed">{cat.fix}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-green" />
            Estimated New Run Cost
          </div>
          <div className="grid sm:grid-cols-3 gap-3 mb-5">
            <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-center">
              <div className="text-[11px] text-muted mb-1 font-mono">Current</div>
              <div className="text-xl font-bold">$1.42</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-center">
              <div className="text-[11px] text-muted mb-1 font-mono">Estimated Waste</div>
              <div className="text-xl font-bold text-red">$0.83</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-center">
              <div className="text-[11px] text-muted mb-1 font-mono">Estimated New Run</div>
              <div className="text-xl font-bold text-green">$0.74–$0.88</div>
            </div>
          </div>
          <section className="bg-[#0d0d0d] rounded-lg p-3">
            <div className="flex items-center gap-2 text-xs font-semibold mb-2">
              <span className="w-1.5 h-1.5 rounded-full bg-yellow-600" />
              Quality Caveat
            </div>
            <p className="text-xs text-muted leading-relaxed">
              This is a demo report using synthetic trace data. Estimated based on trace structure
              and analysis. Actual savings depend on your agent architecture and implementation.
              RunLeak does not guarantee specific savings — we show what the data suggests.
            </p>
          </section>
        </section>

        <div className="text-center pt-4">
          <p className="text-muted text-sm mb-5">Get a free trace autopsy for your agent</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/demo"
              className="bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors inline-flex items-center gap-2"
            >
              Analyze an agent run
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </Link>
            <Link
              href="/find-run-log"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Find my run log
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
