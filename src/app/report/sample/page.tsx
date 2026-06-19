import Link from "next/link";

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
      <nav className="border-b border-[#1a1a1a] bg-black/80 backdrop-blur-sm">
        <div className="mx-auto max-w-5xl px-6 h-14 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-1.5">
            <span className="w-5 h-5 rounded bg-lime flex items-center justify-center">
              <span className="text-black text-xs font-bold">R</span>
            </span>
            <span className="text-base font-semibold tracking-tight">
              <span className="text-lime">Run</span>Leak
            </span>
          </Link>
          <div className="flex items-center gap-5 text-sm">
            <Link href="/demo" className="text-muted hover:text-white transition-colors">Demo</Link>
            <Link href="/submit" className="text-muted hover:text-white transition-colors">Submit trace</Link>
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-5xl px-6 py-16">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Sample Leak Report
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-2">Leak Report</h1>
          <p className="text-muted text-sm">Agent run analysis — sample trace</p>
        </div>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Run Summary
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Baseline Cost</div>
              <div className="text-xl font-bold">$4.82</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Optimized Cost</div>
              <div className="text-xl font-bold text-green">$1.46</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Waste Found</div>
              <div className="text-xl font-bold text-red">73%</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Net Savings</div>
              <div className="text-xl font-bold text-green">$3.28</div>
            </div>
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-red" />
            Leak Score
          </div>
          <div className="flex items-baseline gap-2 mb-1">
            <span className="text-4xl font-bold text-red">72</span>
            <span className="text-lg text-muted">/ 100</span>
            <span className="text-sm text-muted ml-2">— High waste detected</span>
          </div>
          <p className="text-sm text-muted mb-4">
            Multiple leak categories with significant optimization potential.
          </p>
          <div className="w-full bg-[#1a1a1a] rounded-full h-2">
            <div className="bg-red h-2 rounded-full" style={{ width: "72%" }} />
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Cost Breakdown
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Baseline run</span>
              <span className="font-mono font-semibold">$4.82</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-red">Waste (73%)</span>
              <span className="font-mono font-semibold text-red">-$3.52</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Optimizer overhead</span>
              <span className="font-mono font-semibold">+$0.08</span>
            </div>
            <div className="border-t border-[#222] pt-3 flex items-center justify-between">
              <span className="font-semibold text-sm text-green">Optimized run</span>
              <span className="font-mono font-bold text-green">$1.46</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Net savings</span>
              <span className="font-mono font-bold text-green">$3.28 (68%)</span>
            </div>
          </div>
        </section>

        <section className="mb-8 bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="flex items-center gap-2 text-sm font-semibold mb-5">
            <span className="w-2 h-2 rounded-full bg-red" />
            Top Leaks
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted text-[11px] font-mono uppercase tracking-wider border-b border-[#222]">
                  <th className="text-left py-2.5 pr-4 font-normal">Category</th>
                  <th className="text-left py-2.5 pr-4 font-normal">Severity</th>
                  <th className="text-right py-2.5 pr-4 font-normal">Waste</th>
                  <th className="text-right py-2.5 pr-4 font-normal">Cost</th>
                  <th className="text-right py-2.5 pr-4 font-normal">% of Total</th>
                  <th className="text-left py-2.5 font-normal">Fix</th>
                </tr>
              </thead>
              <tbody>
                {leakCategories.map((cat) => (
                  <tr key={cat.name} className="border-b border-[#1a1a1a]/60">
                    <td className="py-3 pr-4 font-mono text-xs text-red">{cat.name}</td>
                    <td className="py-3 pr-4"><SevBadge sev={cat.severity} /></td>
                    <td className="py-3 pr-4 text-right font-mono text-xs">{cat.tokens}</td>
                    <td className="py-3 pr-4 text-right font-mono text-xs">{cat.cost}</td>
                    <td className="py-3 pr-4 text-right font-mono text-xs">{cat.pct}</td>
                    <td className="py-3 text-muted text-xs">{cat.fix}</td>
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
            Net Savings Estimate
          </div>
          <div className="grid sm:grid-cols-3 gap-3 mb-5">
            <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-center">
              <div className="text-[11px] text-muted mb-1 font-mono">Before</div>
              <div className="text-xl font-bold">$4.82</div>
              <div className="text-xs text-muted mt-1">baseline run</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-center">
              <div className="text-[11px] text-muted mb-1 font-mono">Overhead</div>
              <div className="text-xl font-bold">+$0.08</div>
              <div className="text-xs text-muted mt-1">analysis</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4 text-center">
              <div className="text-[11px] text-muted mb-1 font-mono">After</div>
              <div className="text-xl font-bold text-green">$1.46</div>
              <div className="text-xs text-green mt-1">saved $3.28 (68%)</div>
            </div>
          </div>
          <section className="bg-[#0d0d0d] rounded-lg p-3">
            <div className="flex items-center gap-2 text-xs font-semibold mb-2">
              <span className="w-1.5 h-1.5 rounded-full bg-yellow-600" />
              Quality Caveat
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Estimated based on trace structure and analysis. Actual savings depend on your agent architecture and implementation.
              RunLeak does not guarantee specific savings — we show what the data suggests. No guaranteed savings. No magic compression.
            </p>
          </section>
        </section>

        <div className="text-center pt-4">
          <p className="text-muted text-sm mb-5">Want this for your agent?</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/demo"
              className="bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors inline-flex items-center gap-2"
            >
              Run a free leak report
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </Link>
            <Link
              href="/submit"
              className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
            >
              Submit your trace
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
