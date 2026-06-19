import Link from "next/link";

const leakTypes = [
  {
    label: "Repeated Context",
    desc: "Same system prompts and tool outputs injected on every step.",
    severity: "high"
  },
  {
    label: "Tool Output Bloat",
    desc: "Tools return entire files when only a few fields are needed.",
    severity: "high"
  },
  {
    label: "Cache Misses",
    desc: "Every request hits the model even for identical inputs.",
    severity: "medium"
  },
  {
    label: "Model Overkill",
    desc: "Classification and parsing routed through GPT-4o or Opus.",
    severity: "high"
  },
  {
    label: "Planning Loops",
    desc: "Agents reflect, retry, and re-plan in circles.",
    severity: "high"
  },
  {
    label: "Raw File Dumps",
    desc: "Entire codebase dumped into context instead of targeted snippets.",
    severity: "medium"
  },
  {
    label: "Retries",
    desc: "Errors trigger full retries that re-run the failed sequence.",
    severity: "medium"
  },
];

const howSteps = [
  { step: "1", title: "Upload or paste your trace", desc: "Copy the log from any AI agent run — RunLeak parses tokens, models, and tool steps." },
  { step: "2", title: "RunLeak finds the leaks", desc: "Flags repeated context, bloated outputs, cache misses, model overkill, and retries." },
  { step: "3", title: "Get a fix plan", desc: "Each leak gets an estimated waste and a concrete fix. Specific to your trace." },
  { step: "4", title: "Run cheaper next time", desc: "Apply the top fixes. The net savings number tells you exactly what you'd save." },
];

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <ProblemSection />
        <DemoPreview />
        <TraceStylesRow />
        <LeakCategoriesSection />
        <HowItWorks />
        <TrustSection />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}

function Nav() {
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-[#1a1a1a] bg-black/80 backdrop-blur-sm">
      <div className="mx-auto max-w-6xl px-6 h-14 flex items-center justify-between">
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
          <Link href="/report/sample" className="text-muted hover:text-white transition-colors">Sample Report</Link>
          <Link
            href="/demo"
            className="bg-lime text-black px-4 py-1.5 rounded-md font-semibold text-sm hover:bg-[#b8e030] transition-colors"
          >
            Run a free leak report
          </Link>
        </div>
      </div>
    </nav>
  );
}

function Hero() {
  return (
    <section className="pt-28 pb-20 px-6">
      <div className="mx-auto max-w-6xl">
        <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#2a2a2a] text-xs text-muted mb-6">
              Agent cost autopsy
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.1] mb-5">
              Your AI agent is <span className="text-red">leaking money</span>.
            </h1>
            <p className="text-base sm:text-lg text-muted leading-relaxed mb-8 max-w-xl">
              Upload an agent trace. RunLeak shows repeated context, bloated tool output, cache misses, model overkill, planning loops, and the exact dollars wasted.
            </p>
            <div className="flex flex-col sm:flex-row items-start gap-3 mb-10">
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
                href="/demo"
                className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
              >
                Try demo trace
              </Link>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5">
              {["Repeated Context", "Tool Output Bloat", "Cache Misses", "Model Overkill", "Retry Loops"].map(item => (
                <span key={item} className="text-xs text-muted font-mono flex items-center gap-1.5">
                  <span className="w-1 h-1 rounded-full bg-red/60" />
                  {item}
                </span>
              ))}
            </div>
          </div>
          <div className="min-w-0">
            <HeroCard />
          </div>
        </div>
      </div>
    </section>
  );
}

function HeroCard() {
  return (
    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl overflow-hidden shadow-2xl shadow-black/50">
      <div className="border-b border-[#1a1a1a] px-5 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-yellow-600/60" />
            <span className="w-2.5 h-2.5 rounded-full bg-green/60" />
          </div>
          <span className="text-xs text-muted font-mono">Leak Report — Agent Run #0214</span>
        </div>
        <span className="text-[10px] font-mono text-muted px-2 py-0.5 rounded border border-[#2a2a2a]">v0</span>
      </div>
      <div className="p-5 space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
            <div className="text-[11px] text-muted mb-1 font-mono">Baseline Run</div>
            <div className="text-xl font-bold tracking-tight">$4.82</div>
          </div>
          <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
            <div className="text-[11px] text-muted mb-1 font-mono">Waste Found</div>
            <div className="text-xl font-bold text-red tracking-tight">73%</div>
          </div>
          <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
            <div className="text-[11px] text-muted mb-1 font-mono">Analysis Overhead</div>
            <div className="text-xl font-bold tracking-tight">$0.08</div>
          </div>
          <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
            <div className="text-[11px] text-muted mb-1 font-mono">Net Savings</div>
            <div className="text-xl font-bold text-green tracking-tight">68%</div>
          </div>
        </div>
        <div className="flex items-center justify-between bg-[#111] border border-[#222] rounded-lg px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono text-muted">Leak Score</span>
            <span className="text-lg font-bold text-red">72</span>
            <span className="text-xs text-muted">/ 100</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-muted">Top Leak</span>
            <span className="text-[11px] font-mono text-red bg-red/10 px-2 py-0.5 rounded">Repeated Context</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] font-mono text-muted mb-2.5">Trace Timeline</div>
          <div className="space-y-1">
            {[
              { id: "call_01", desc: "loaded system + repo context", tokens: "31,244", type: "input" },
              { id: "call_02", desc: "repeated repo context", tokens: "28,119 repeated", type: "leak" },
              { id: "tool_03", desc: "raw terminal dump", tokens: "44,802 raw", type: "leak" },
              { id: "call_04", desc: "frontier model overkill", tokens: "$0.37 avoidable", type: "leak" },
            ].map((item) => (
              <div key={item.id} className={`flex items-center gap-2.5 text-[11px] font-mono px-2.5 py-1.5 rounded ${
                item.type === "leak" ? "bg-red/5" : ""
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  item.type === "leak" ? "bg-red" : "bg-muted"
                }`} />
                <span className="text-muted w-14 shrink-0">{item.id}</span>
                <span className={item.type === "leak" ? "text-white" : "text-muted"}>{item.desc}</span>
                <span className="text-muted ml-auto shrink-0">{item.tokens}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ProblemSection() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl">
        <p className="text-base sm:text-lg text-muted leading-relaxed text-center">
          Agents don&apos;t just answer prompts. They read files, call tools, retry failures, and carry context across steps. That turns working memory into tokens. <span className="text-white">RunLeak shows where those tokens leaked.</span>
        </p>
        <div className="mt-8 text-center">
          <p className="text-sm text-muted italic border-l-2 border-lime/40 pl-4 inline-block text-left">
            &ldquo;Most AI cost tools show what you spent. RunLeak shows what you wasted.&rdquo;
          </p>
        </div>
      </div>
    </section>
  );
}

function DemoPreview() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-5xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">Sample leak report</h2>
        <p className="text-muted text-sm text-center mb-10 max-w-lg mx-auto">
          What a real analysis looks like. Every trace produces this structure.
        </p>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl overflow-hidden">
          <div className="border-b border-[#1a1a1a] px-5 py-2.5 flex items-center gap-3 text-xs text-muted font-mono">
            <span className="w-2 h-2 rounded-full bg-green" />
            Report
            <span className="text-muted/50 mx-1">/</span>
            <span>sample-trace-0214</span>
          </div>
          <div className="p-5 space-y-6">
            <div>
              <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">What happened</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
                  <div className="text-[11px] text-muted mb-1">Baseline cost</div>
                  <div className="text-lg font-bold">$4.82</div>
                </div>
                <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
                  <div className="text-[11px] text-muted mb-1">Waste found</div>
                  <div className="text-lg font-bold text-red">73%</div>
                </div>
                <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
                  <div className="text-[11px] text-muted mb-1">Analysis overhead</div>
                  <div className="text-lg font-bold">$0.08</div>
                </div>
                <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
                  <div className="text-[11px] text-muted mb-1">Optimized run</div>
                  <div className="text-lg font-bold text-green">$1.46</div>
                </div>
              </div>
            </div>
            <div>
              <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">Where it leaked</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#111] border border-[#222] rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-red" />
                    <span className="text-[11px] font-mono text-red">Repeated Context</span>
                  </div>
                  <div className="text-lg font-bold">$0.32</div>
                </div>
                <div className="bg-[#111] border border-[#222] rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-red" />
                    <span className="text-[11px] font-mono text-red">Bloat</span>
                  </div>
                  <div className="text-lg font-bold">$0.25</div>
                </div>
                <div className="bg-[#111] border border-[#222] rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-yellow-600" />
                    <span className="text-[11px] font-mono text-yellow-500">Cache</span>
                  </div>
                  <div className="text-lg font-bold">$0.07</div>
                </div>
                <div className="bg-[#111] border border-[#222] rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-red" />
                    <span className="text-[11px] font-mono text-red">Overkill</span>
                  </div>
                  <div className="text-lg font-bold">$0.37</div>
                </div>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <Link
                href="/report/sample"
                className="bg-lime text-black px-5 py-2.5 rounded-md font-semibold text-sm hover:bg-[#b8e030] transition-colors inline-flex items-center gap-2 self-start"
              >
                View full sample report
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </Link>
              <Link
                href="/demo"
                className="border border-[#333] text-white px-5 py-2.5 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors self-start"
              >
                Run your own trace
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function TraceStylesRow() {
  return (
    <div className="py-8 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl text-center">
        <p className="text-xs text-muted font-mono leading-relaxed">
          Works with redacted traces from OpenAI, Anthropic, LangChain, Cursor / Claude Code-style runs, and custom logs.
        </p>
      </div>
    </div>
  );
}

function LeakCategoriesSection() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a] bg-[#0a0a0a]">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl sm:text-3xl font-bold text-center mb-3">Seven ways agents waste tokens</h2>
        <p className="text-muted text-sm text-center mb-10 max-w-xl mx-auto">
          Every leak category maps to a specific pattern in your trace — and a fix.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted text-[11px] font-mono uppercase tracking-wider border-b border-[#222]">
                <th className="text-left py-3 pr-4 font-normal">Leak</th>
                <th className="text-left py-3 pr-4 font-normal">Description</th>
                <th className="text-right py-3 font-normal">Impact</th>
              </tr>
            </thead>
            <tbody>
              {leakTypes.map((leak) => (
                <tr key={leak.label} className="border-b border-[#1a1a1a]/60">
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-2.5">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        leak.severity === "high" ? "bg-red" : "bg-yellow-600"
                      }`} />
                      <span className="font-mono text-xs">{leak.label}</span>
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-muted text-xs">{leak.desc}</td>
                  <td className="py-3 text-right">
                    <span className={`text-[11px] font-mono px-2 py-0.5 rounded ${
                      leak.severity === "high"
                        ? "bg-red/10 text-red"
                        : "bg-yellow-900/20 text-yellow-500"
                    }`}>
                      {leak.severity === "high" ? "high" : "medium"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-5xl">
        <h2 className="text-2xl sm:text-3xl font-bold text-center mb-3">How it works</h2>
        <p className="text-muted text-sm text-center mb-14 max-w-xl mx-auto">
          From trace to fix plan in under 30 seconds.
        </p>
        <div className="grid sm:grid-cols-4 gap-6">
          {howSteps.map((item) => (
            <div key={item.step} className="text-center">
              <div className="w-9 h-9 rounded-full bg-[#1a1a1a] border border-[#333] text-lime font-bold flex items-center justify-center mx-auto mb-3 text-sm">
                {item.step}
              </div>
              <h3 className="font-semibold text-sm mb-2">{item.title}</h3>
              <p className="text-xs text-muted leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function TrustSection() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-2xl">
        <h2 className="text-lg font-bold mb-4 text-center">Privacy & trust</h2>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg p-5">
          <p className="text-sm text-muted leading-relaxed">
            Do not upload secrets, API keys, customer PII, or confidential source code. v0 works best with redacted traces and metadata. Local/private analysis mode is planned.
          </p>
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl text-center">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3">Find your leaks. Fix your spend.</h2>
        <p className="text-muted text-sm mb-8 max-w-md mx-auto">
          Drop a trace. Get a fix plan. Run cheaper next time.
        </p>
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
            href="/report/sample"
            className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
          >
            View sample report
          </Link>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-[#1a1a1a] py-6 px-6">
      <div className="mx-auto max-w-6xl flex items-center justify-between text-xs text-muted">
        <span className="font-semibold">
          <span className="text-lime">Run</span>Leak
        </span>
        <span>Find your leaks. Fix your spend.</span>
      </div>
    </footer>
  );
}
