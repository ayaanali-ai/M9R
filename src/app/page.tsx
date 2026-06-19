import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const howItWorksCards = [
  {
    icon: "01",
    title: "Parse the run",
    desc: "Read the execution trace and break it into model calls, tool calls, retries, retrieval steps, cache events, token usage, and latency.",
  },
  {
    icon: "02",
    title: "Price every step",
    desc: "Apply provider-specific pricing to every model call and tool invocation. Build a per-step cost ledger.",
  },
  {
    icon: "03",
    title: "Detect leaks",
    desc: "Run each step through the leak detector suite: repeated context, model overkill, tool bloat, retry loops, cache misses, duplicate calls, and more.",
  },
  {
    icon: "04",
    title: "Show evidence",
    desc: "Every finding includes the exact step, the pattern detected, the token and cost impact, and the detection confidence.",
  },
  {
    icon: "05",
    title: "Generate fixes",
    desc: "For each confirmed leak, produce a specific, actionable fix with an estimated savings range.",
  },
];

const faqs = [
  {
    q: "What is an agent run log?",
    a: "A record of one AI-agent execution: the prompts, model calls, tool calls, retries, retrieved context, token usage, latency, errors, and final output.",
  },
  {
    q: "What is a trace?",
    a: "A trace is the same thing as a run log — the step-by-step execution receipt for one agent run. Some tools call it a trace (LangSmith, Langfuse) and others call it a run log.",
  },
  {
    q: "Do I need LangSmith or Langfuse?",
    a: "No. RunLeak accepts JSON logs, LangSmith exports, Langfuse exports, OpenAI Agents traces, Vercel AI SDK telemetry exports, and custom logs. If your agent produces structured output, it probably works.",
  },
  {
    q: "Are you just sending my trace to another AI model?",
    a: "No. The core leak detection is based on trace structure, token usage, repeated context, tool calls, retries, cache behavior, model choice, and cost modeling. An LLM may be used to explain findings in plain English, but every leak must be backed by trace evidence.",
  },
  {
    q: "Does RunLeak train on my data?",
    a: "No. We do not train models on uploaded traces. Your trace data is used only to generate the requested report.",
  },
  {
    q: "Can RunLeak guarantee savings?",
    a: "No. RunLeak provides estimates and recommendations. Actual savings depend on your agent architecture, provider pricing, traffic, and whether you apply the fixes.",
  },
  {
    q: "What if my trace contains sensitive data?",
    a: "Redact sensitive values before upload. RunLeak also runs automatic secret redaction. Reports hide raw content by default. See our Security page for details.",
  },
  {
    q: "Can I delete uploaded runs?",
    a: "Yes. You can delete individual uploaded runs at any time. Account deletion is also available on request.",
  },
  {
    q: "What data does RunLeak need?",
    a: "At minimum: model calls with token usage or prompt text. For richer analysis: tool calls, retries, latency, cache events, and error data.",
  },
  {
    q: "Is this for production teams or indie builders?",
    a: "Both. Indie builders get immediate, actionable leak reports. Teams can integrate RunLeak into their deployment pipeline for per-release cost regression monitoring.",
  },
];

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <WhatIsRunLog />
        <HowItWorksSection />
        <ArchitectureSection />
        <SampleReportPreview />
        <FaqSection />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}

function Hero() {
  return (
    <section className="pt-32 pb-20 px-6">
      <div className="mx-auto max-w-4xl text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#2a2a2a] text-xs text-muted mb-6">
          Trace-level cost debugger
        </div>
        <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.1] mb-6">
          Find the expensive step in your AI agent.
        </h1>
        <p className="text-base sm:text-lg text-muted leading-relaxed max-w-2xl mx-auto mb-8">
          RunLeak analyzes agent run logs and shows where your workflow leaked money through
          repeated context, bloated tool outputs, retries, cache misses, duplicate tool calls,
          and model overkill.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-8">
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
            href="/report/sample"
            className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
          >
            View sample leak report
          </Link>
        </div>
        <p className="text-xs text-muted max-w-xl mx-auto leading-relaxed">
          No black-box AI audit. Every finding includes the exact step, cost impact, evidence,
          and recommended fix.
        </p>
      </div>
    </section>
  );
}

function WhatIsRunLog() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">
          Don&apos;t know what a trace is?
        </h2>
        <p className="text-muted text-sm text-center mb-8 max-w-xl mx-auto">
          Every AI agent run produces one.
        </p>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <p className="text-sm text-muted leading-relaxed mb-6">
            A trace is the receipt for one AI-agent run. It shows the step-by-step execution:
            prompts, model calls, tool calls, retries, retrieved context, token usage, latency,
            errors, and final output.
          </p>
          <p className="text-sm text-muted leading-relaxed mb-6">
            RunLeak accepts traces, run logs, JSON logs, or exports from tools like LangSmith,
            Langfuse, OpenAI Agents SDK, Vercel AI SDK telemetry, or custom agent logs.
          </p>
          <Link
            href="/find-run-log"
            className="inline-flex items-center gap-2 text-lime text-sm hover:underline font-semibold"
          >
            Find my run log
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </Link>
        </div>
      </div>
    </section>
  );
}

function HowItWorksSection() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-5xl">
        <h2 className="text-2xl sm:text-3xl font-bold text-center mb-3">How RunLeak works</h2>
        <p className="text-muted text-sm text-center mb-12 max-w-xl mx-auto">
          RunLeak does not guess from your bill. It reads the execution trace, breaks it into
          model calls, tool calls, retries, retrieval steps, cache events, token usage, and
          latency, then detects specific cost-waste patterns.
        </p>
        <div className="grid sm:grid-cols-5 gap-4">
          {howItWorksCards.map((card) => (
            <div
              key={card.icon}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5 text-center"
            >
              <div className="w-8 h-8 rounded-full bg-[#1a1a1a] border border-[#333] text-lime font-bold flex items-center justify-center mx-auto mb-3 text-xs">
                {card.icon}
              </div>
              <h3 className="font-semibold text-sm mb-2">{card.title}</h3>
              <p className="text-xs text-muted leading-relaxed">{card.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function ArchitectureSection() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a] bg-[#080808]">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-lg font-bold text-center mb-6 font-mono text-muted">
          Trace Ingest → Normalization → Cost Engine → Leak Detectors → Severity Scoring → Fix Report
        </h2>
        <div className="grid sm:grid-cols-6 gap-2 text-center">
          {["Trace Ingest", "Normalization", "Cost Engine", "Leak Detectors", "Severity Scoring", "Fix Report"].map(
            (step) => (
              <div
                key={step}
                className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg px-3 py-4"
              >
                <div className="text-[10px] font-mono text-muted leading-relaxed">{step}</div>
              </div>
            ),
          )}
        </div>
      </div>
    </section>
  );
}

function SampleReportPreview() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-5xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">Sample leak report</h2>
        <p className="text-muted text-sm text-center mb-3 max-w-lg mx-auto">
          Demo report using synthetic trace data.
        </p>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl overflow-hidden">
          <div className="border-b border-[#1a1a1a] px-5 py-2.5 flex items-center gap-3 text-xs text-muted font-mono">
            <span className="w-2 h-2 rounded-full bg-green" />
            Leak Report — Synthetic Demo
          </div>
          <div className="p-5 space-y-6">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] text-muted mb-1 font-mono">Run cost</div>
                <div className="text-xl font-bold">$1.42</div>
              </div>
              <div className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] text-muted mb-1 font-mono">Estimated waste</div>
                <div className="text-xl font-bold text-red">$0.83</div>
              </div>
              <div className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] text-muted mb-1 font-mono">Leak score</div>
                <div className="text-xl font-bold text-red">78/100</div>
              </div>
              <div className="bg-[#111] border border-[#222] rounded-lg p-4">
                <div className="text-[11px] text-muted mb-1 font-mono">Estimated savings</div>
                <div className="text-xl font-bold text-green">$0.74–$0.88</div>
              </div>
            </div>

            <div className="bg-red/5 border border-red/20 rounded-lg p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="w-1.5 h-1.5 rounded-full bg-red" />
                <span className="text-[11px] font-mono text-red font-semibold uppercase tracking-wider">
                  Critical Leak: Repeated Context Across Model Calls
                </span>
              </div>
              <div className="text-xs text-muted space-y-1 leading-relaxed">
                <p>
                  <span className="text-white font-mono">Evidence:</span> Steps 4, 5, 6, and 7
                  shared 91% prompt similarity. The same 18,420-token context block was passed four
                  times.
                </p>
                <p>
                  <span className="text-white font-mono">Impact:</span> Repeated context accounted
                  for an estimated <span className="text-red">$0.51</span> of total run cost.
                </p>
                <p>
                  <span className="text-white font-mono">Fix:</span> Cache the document summary
                  after Step 3. Pass a reference ID into later steps instead of the full context
                  block.
                </p>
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
                Analyze your own trace
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function FaqSection() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-2xl sm:text-3xl font-bold text-center mb-3">FAQ</h2>
        <p className="text-muted text-sm text-center mb-10 max-w-lg mx-auto">
          Questions about traces, leaks, and how RunLeak works.
        </p>
        <div className="space-y-3">
          {faqs.map((faq) => (
            <details
              key={faq.q}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg overflow-hidden group"
            >
              <summary className="px-5 py-3.5 text-sm font-medium cursor-pointer hover:bg-[#111] transition-colors list-none flex items-center justify-between">
                <span>{faq.q}</span>
                <svg
                  className="w-4 h-4 text-muted shrink-0 ml-2 group-open:rotate-180 transition-transform"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </summary>
              <div className="px-5 pb-4 pt-1">
                <p className="text-sm text-muted leading-relaxed">{faq.a}</p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="py-20 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl text-center">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3">
          Find your leaks. Fix your spend.
        </h2>
        <p className="text-muted text-sm mb-8 max-w-md mx-auto">
          Send one redacted run log. We&apos;ll return the top leaks, affected steps, estimated
          waste, and suggested fixes.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href="/demo"
            className="bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors inline-flex items-center gap-2"
          >
            Get a free trace autopsy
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
