import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const proofItems = [
  "Local CLI analyzer",
  "RunLeak JSON live",
  "Repeated-context detection",
  "Cost attribution",
  "Markdown + JSON reports",
  "Redaction CLI",
];

const currentTraceShapes = ["RunLeak JSON"];

const testingTraceShapes = [
  "Claude Code-style traces",
  "Codex/OpenTelemetry-style traces",
  "LangGraph/LangChain-style traces",
  "generic coding-agent logs",
  "custom tool-using workflow logs",
];

const liveDetectors = ["Repeated Context"];

const roadmapDetectors = [
  "Tool-output bloat",
  "Retry loops",
  "Cache misses",
  "Duplicate tool calls",
  "Model overkill",
  "Planning loops",
  "Raw file dumps",
  "Unused retrieval",
];

const terminalBlocks = [
  {
    cmd: "npm run analyze -- cases/001-repeated-context/bad_trace.json",
    out: [
      "same 18,420-token context block",
      "5 occurrences",
      "4 wasted occurrences",
      "~$0.18 detected repeated-context waste",
    ],
  },
  {
    cmd: "npm run compare -- cases/001-repeated-context/bad_trace.json cases/001-repeated-context/fixed_trace.json",
    out: [
      "Bad run: $1.42",
      "Fixed run: $0.74",
      "Detected waste: $0.18",
      "Unattributed delta: $0.50",
    ],
  },
  {
    cmd: "npm run redact -- --input cases/006-redaction/dirty_trace.json --output cases/006-redaction/redacted_trace.json",
    out: [
      "Scanning for secret patterns…",
      "Redacted: OpenAI keys, bearer tokens, emails",
      "Wrote cases/006-redaction/redacted_trace.json",
    ],
  },
];

const faqs = [
  {
    q: "What does RunLeak actually do today?",
    a: "RunLeak is a local analyzer that reads RunLeak JSON traces, detects repeated-context waste, attributes cost per step, and emits Markdown and JSON reports. There is also a redaction CLI. Everything else on the roadmap is clearly marked.",
  },
  {
    q: "What is a trace?",
    a: "A trace is the step-by-step receipt for one agentic workflow run: prompts, model calls, tool calls, retries, retrieved context, token usage, latency, errors, and final output. Some tools call it a run log.",
  },
  {
    q: "Which trace formats are supported?",
    a: "RunLeak JSON works today. Claude Code-style, Codex/OpenTelemetry-style, LangGraph/LangChain-style, generic coding-agent, and custom tool-using workflow logs are trace-shape targets being tested next, not official integrations.",
  },
  {
    q: "Are you sending my trace to another AI model?",
    a: "No. Detection is structural: token math, repeated block hashing, similarity, and cost modeling. No third-party model call is required to produce a finding.",
  },
  {
    q: "Do you have customer savings to point to?",
    a: "No. RunLeak is synthetic-proof only right now. We do not claim customer savings or production wins. Real redacted traces are the next milestone.",
  },
  {
    q: "Can RunLeak guarantee savings?",
    a: "No. RunLeak reports detected waste with cost assumptions and confidence. Whether you realize savings depends on your agent, your traffic, and whether you apply the fixes.",
  },
  {
    q: "What if my trace contains secrets or PII?",
    a: "Redact before sending. The local CLI ships a redaction command. Do not submit API keys, secrets, private keys, customer PII, PHI, payment data, or regulated sensitive data.",
  },
];

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <ProofCards />
        <AgenticWorkflows />
        <ProofCard />
        <TerminalProof />
        <DetectorStatus />
        <EvidenceBeforeNarrative />
        <GovernorRoadmap />
        <CredibilityBlock />
        <FaqSection />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}

function Hero() {
  return (
    <section className="pt-32 pb-16 px-6">
      <div className="mx-auto max-w-4xl text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#2a2a2a] text-xs text-muted mb-6">
          Cost dashboards show the bill. RunLeak shows the leak.
        </div>
        <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.1] mb-6">
          RunLeak is the resource ledger for AI agents.
        </h1>
        <p className="text-base sm:text-lg text-muted leading-relaxed max-w-2xl mx-auto mb-6">
          AI agents waste inference through repeated context, bloated tool outputs, retry loops,
          and oversized model calls. RunLeak detects the waste, explains the root cause, and
          translates it into tokens, dollars, latency, estimated energy, heat, and infrastructure
          burden.
        </p>
        <p className="text-sm text-white/80 font-medium mb-6">
          Today AI waste costs money. Tomorrow it costs mass and energy.
        </p>
        <div className="inline-flex flex-wrap items-center justify-center gap-2 mb-8 text-[11px] font-mono text-muted">
          <span className="px-2 py-1 rounded border border-[#222] bg-[#0d0d0d]">
            <span className="text-lime">●</span> RunLeak JSON live
          </span>
          <span className="px-2 py-1 rounded border border-[#222] bg-[#0d0d0d]">
            Repeated-context detector only
          </span>
          <span className="px-2 py-1 rounded border border-[#222] bg-[#0d0d0d]">
            Client-side analysis
          </span>
          <span className="px-2 py-1 rounded border border-[#222] bg-[#0d0d0d]">
            Coding-agent trace shapes next
          </span>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href="/clinic"
            className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#1648cc] transition-colors inline-flex items-center gap-2"
          >
            Analyze a redacted trace
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </Link>
          <Link
            href="/report/sample"
            className="border border-[#333] text-white px-6 py-3 rounded-md font-semibold text-sm hover:bg-[#111] transition-colors"
          >
            View Mass &amp; Energy Ledger
          </Link>
        </div>
      </div>
    </section>
  );
}

const proofCards = [
  {
    title: "Detect Waste",
    body: "Repeated context, retry loops, bloated tool outputs, cache misses, and model overkill.",
  },
  {
    title: "Explain Root Cause",
    body: "Trace evidence is converted into plain-English diagnosis and implementation fixes.",
  },
  {
    title: "Prevent Future Runs",
    body: "Recommendations for caching, compression, model routing, budget gates, and loop control.",
  },
  {
    title: "Measure Resource Burden",
    body: "Translate avoidable inference into estimated energy, heat, and infrastructure pressure.",
  },
];

function ProofCards() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-5xl">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {proofCards.map((c) => (
            <div
              key={c.title}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5"
            >
              <div className="text-sm font-semibold mb-2">{c.title}</div>
              <p className="text-xs text-muted leading-relaxed">{c.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function EvidenceBeforeNarrative() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl text-center">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3">Evidence before narrative.</h2>
        <p className="text-muted text-sm leading-relaxed max-w-2xl mx-auto">
          RunLeak does not claim exact hardware energy usage or guaranteed savings. It starts
          with measurable trace evidence: tokens, calls, repeated spans, tool outputs, latency,
          and cost assumptions. Energy and heat are modeled estimates until connected to real
          telemetry.
        </p>
      </div>
    </section>
  );
}

const governorStages = [
  "Post-run analyzer",
  "Root-cause diagnosis",
  "Prevention recommendations",
  "Benchmark harness",
  "Runtime controller",
  "Resource-aware workload routing",
  "Infrastructure-aware AI governor",
];

function GovernorRoadmap() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">
          From Analyzer to Governor
        </h2>
        <p className="text-muted text-sm text-center mb-10 max-w-2xl mx-auto leading-relaxed">
          RunLeak starts by analyzing completed traces. The next step is a runtime
          controller that prevents waste before the next model call happens — caching
          repeated context, blocking redundant tool calls, compressing oversized tool
          outputs, routing simple calls to smaller models, pausing loops, applying budget
          gates, and estimating energy/heat burden before execution.
        </p>
        <ol className="grid sm:grid-cols-2 gap-2">
          {governorStages.map((stage, i) => (
            <li
              key={stage}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-lg px-4 py-3 text-sm flex items-center gap-3"
            >
              <span className="text-[11px] font-mono text-lime w-5 shrink-0">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className={i === 0 ? "" : "text-muted"}>{stage}</span>
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted text-center mt-6">
          Stages beyond the post-run analyzer are roadmap, not shipped features.
        </p>
      </div>
    </section>
  );
}

function AgenticWorkflows() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">
          Built for agentic workflows
        </h2>
        <p className="text-muted text-sm text-center mb-10 max-w-2xl mx-auto leading-relaxed">
          RunLeak is not tied to one model. It inspects the trace of the run: model calls,
          prompt blocks, tool calls, repeated context, token estimates, and cost assumptions.
        </p>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● Current support
            </div>
            <ul className="space-y-2 text-sm">
              {currentTraceShapes.map((shape) => (
                <li key={shape} className="flex items-center gap-2">
                  <span className="text-lime">✓</span>
                  <span>{shape}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">
              ○ Testing next
            </div>
            <ul className="space-y-2 text-sm text-muted">
              {testingTraceShapes.map((shape) => (
                <li key={shape} className="flex items-center gap-2">
                  <span>○</span>
                  <span>{shape}</span>
                </li>
              ))}
            </ul>
            <div className="mt-5 border-t border-[#1a1a1a] pt-4 text-xs text-muted leading-relaxed">
              These are not official integrations yet. They are trace-shape targets.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function ProofCard() {
  return (
    <section className="pb-16 px-6">
      <div className="mx-auto max-w-3xl">
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Detected repeated-context waste</div>
              <div className="text-2xl font-bold text-red">$0.18</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Repeated block</div>
              <div className="text-sm font-mono">18,420 tokens × 5 occurrences</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Wasted steps</div>
              <div className="text-sm font-mono">step-4, step-5, step-6, step-7</div>
            </div>
            <div className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="text-[11px] text-muted mb-1 font-mono">Trace type</div>
              <div className="text-sm font-mono">Synthetic benchmark. Not customer data.</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function TerminalProof() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">Terminal proof</h2>
        <p className="text-muted text-sm text-center mb-10 max-w-2xl mx-auto leading-relaxed">
          RunLeak is currently a working local analyzer, not a black-box SaaS claim. The terminal
          proof shows repeated-context detection, cost attribution, and redaction running on
          synthetic traces.
        </p>
        <div className="space-y-4">
          {terminalBlocks.map((t) => (
            <div key={t.cmd} className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl overflow-hidden">
              <div className="border-b border-[#1a1a1a] px-4 py-2 flex items-center gap-2 text-[11px] font-mono text-muted">
                <span className="w-2 h-2 rounded-full bg-red/70" />
                <span className="w-2 h-2 rounded-full bg-yellow-500/70" />
                <span className="w-2 h-2 rounded-full bg-green/70" />
                <span className="ml-2">~/runleak</span>
              </div>
              <div className="p-4 font-mono text-xs leading-relaxed">
                <div className="text-white"><span className="text-lime">$</span> {t.cmd}</div>
                <div className="mt-2 space-y-0.5 text-muted">
                  {t.out.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function DetectorStatus() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">Detector status</h2>
        <p className="text-muted text-sm text-center mb-10 max-w-xl mx-auto">
          We are deliberate about what is live and what is on the roadmap.
        </p>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
              ● Live
            </div>
            <ul className="space-y-2 text-sm">
              {liveDetectors.map((d) => (
                <li key={d} className="flex items-center gap-2">
                  <span className="text-lime">✓</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
            <div className="text-[11px] font-mono text-muted mb-3 uppercase tracking-wider">
              ○ Roadmap
            </div>
            <ul className="space-y-2 text-sm text-muted">
              {roadmapDetectors.map((d) => (
                <li key={d} className="flex items-center gap-2">
                  <span>○</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function CredibilityBlock() {
  return (
    <section className="py-16 px-6 border-t border-[#1a1a1a]">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-2xl sm:text-3xl font-bold mb-3 text-center">Current proof</h2>
        <p className="text-muted text-sm text-center mb-8 max-w-xl mx-auto">
          What actually exists today.
        </p>
        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <ul className="grid sm:grid-cols-2 gap-3">
            {proofItems.map((p) => (
              <li key={p} className="flex items-start gap-2 text-sm">
                <span className="text-lime mt-0.5">✓</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 border-t border-[#1a1a1a] pt-4 text-xs text-muted leading-relaxed">
            RunLeak is currently synthetic-proof only. No customer savings claims yet.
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
          Honest answers about what RunLeak is and is not.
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
          Analyze a redacted trace in your browser.
        </h2>
        <p className="text-muted text-sm mb-8 max-w-md mx-auto">
          Affected steps, repeated-context evidence, estimated waste, cost assumptions, caveats,
          and an advisory prevention plan.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href="/clinic"
            className="bg-lime text-white px-6 py-3 rounded-md font-bold text-sm hover:bg-[#1648cc] transition-colors inline-flex items-center gap-2"
          >
            Analyze a redacted trace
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
