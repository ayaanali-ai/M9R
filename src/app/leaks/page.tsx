import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

type Leak = {
  name: string;
  definition: string;
  cost: string;
  detection: string;
  example: string;
  fix: string;
};

const liveLeaks: Leak[] = [
  {
    name: "Repeated Context",
    definition:
      "Occurs when the same or highly similar context block is passed into multiple model calls instead of being summarized, cached, or referenced.",
    cost: "Every redundant pass of a large context block multiplies input token costs linearly with each step.",
    detection:
      "Block ID and similarity matching across model calls. Stable blocks above the token threshold are flagged when they repeat.",
    example:
      "An agent passes the same 18,420-token document to step-3 through step-7 instead of caching after the first use.",
    fix: "Summarize once, cache the summary, pass a reference ID, or reduce the context window for later steps.",
  },
];

const roadmapLeaks: Leak[] = [
  {
    name: "Tool Output Bloat",
    definition:
      "A tool returns far more data than the model needs, then that bloat rides along as input tokens in every later call.",
    cost: "Oversized tool outputs are charged as input tokens for every subsequent model call that retains them.",
    detection: "Roadmap: compare tool output size against actual usage in the following prompt.",
    example: "A search tool returns 44k tokens of raw output when only an exit code was needed.",
    fix: "Set per-tool size limits. Truncate verbose returns. Use structured output schemas.",
  },
  {
    name: "Retry Loop",
    definition:
      "A failed step triggers a full retry that re-runs the entire sequence instead of resuming from the failure point.",
    cost: "Full retries can double or triple run cost when they re-invoke expensive model calls.",
    detection: "Roadmap: detect repeated identical model-call sequences within a short window.",
    example: "A tool timeout triggers a full re-plan and re-execution cycle.",
    fix: "Structured error handling, exponential backoff, partial retry at the step level.",
  },
  {
    name: "Cache Miss",
    definition: "Identical or semantically equivalent model requests are issued without caching.",
    cost: "Each miss charges full inference cost for results that could have been served from cache.",
    detection: "Roadmap: compare recent model inputs for exact or near-exact matches.",
    example: "Same search params called three times in 30 seconds.",
    fix: "Response caching for deterministic requests. Semantic caching for similar queries.",
  },
  {
    name: "Duplicate Tool Call",
    definition: "The same tool is called multiple times with the same or overlapping parameters within one run.",
    cost: "Wastes tool execution cost and the input/output token cost of including the result in context.",
    detection: "Roadmap: compare tool name, parameters, and timestamps across steps.",
    example: "A code review agent calls read_file on the same module three times.",
    fix: "Cache tool results within a run. Check before re-invoking.",
  },
  {
    name: "Model Overkill",
    definition: "A routine task is routed to an expensive frontier model.",
    cost: "Frontier models cost 10–30x more per token than smaller models for equivalent simple output.",
    detection: "Roadmap: classify task type and check against the model tier used.",
    example: "Every file classification runs through GPT-4o instead of a cheaper model.",
    fix: "Route simple tasks to smaller models. Define model routing rules by task type.",
  },
  {
    name: "Planning Loop",
    definition: "The agent repeatedly re-plans without making forward progress.",
    cost: "Each unnecessary planning step adds model call cost with no output contribution.",
    detection: "Roadmap: detect plan/reflect/re-plan patterns beyond a configurable threshold.",
    example: "An agent re-plans three times before executing anything.",
    fix: "Cap planning steps. Require a tool call or output after N plan steps.",
  },
  {
    name: "Raw File Dump",
    definition: "An entire file or codebase dump is loaded when only a specific section is needed.",
    cost: "Large file dumps consume token budgets and ride along as input tokens later.",
    detection: "Roadmap: flag file reads that return more than a threshold and are reused downstream.",
    example: "A 10k-token source file is dumped when only the function signature was needed.",
    fix: "Replace full reads with targeted snippets, line-range reads, or summaries.",
  },
  {
    name: "Unused Retrieval",
    definition: "Retrieved context is paid for but never referenced in output or downstream reasoning.",
    cost: "Paid twice: retrieval cost and input token cost of including unused chunks.",
    detection: "Roadmap: compare retrieved chunks against the model output.",
    example: "RAG step retrieves 8k tokens of docs the model never cites.",
    fix: "Reduce top-K. Add relevance filtering. Only include chunks that actually inform the response.",
  },
];

const liveTraceShapes = ["RunLeak JSON"];

const testingTraceShapes = [
  "Claude Code-style",
  "Codex/OpenTelemetry-style",
  "LangGraph/LangChain-style",
  "generic coding-agent logs",
];

function LeakCard({ leak, live }: { leak: Leak; live: boolean }) {
  return (
    <section className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl overflow-hidden">
      <div className="border-b border-[#1a1a1a] px-6 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`w-2 h-2 rounded-full shrink-0 ${live ? "bg-lime" : "bg-muted"}`} />
          <h2 className="font-semibold text-sm">{leak.name}</h2>
        </div>
        <span
          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
            live ? "bg-lime/10 text-lime border-lime/30" : "bg-zinc-800/50 text-muted border-zinc-700"
          }`}
        >
          {live ? "live" : "roadmap"}
        </span>
      </div>
      <div className="p-6 space-y-4">
        <div>
          <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">Definition</div>
          <p className="text-sm text-white leading-relaxed">{leak.definition}</p>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
            <div className="text-[11px] font-mono text-muted mb-1">Why it costs money</div>
            <p className="text-xs text-muted leading-relaxed">{leak.cost}</p>
          </div>
          <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
            <div className="text-[11px] font-mono text-muted mb-1">Detection</div>
            <p className="text-xs text-muted leading-relaxed">{leak.detection}</p>
          </div>
        </div>
        <div className="bg-[#111] border border-[#222] rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-muted mb-1">Example</div>
          <p className="text-xs text-muted leading-relaxed">{leak.example}</p>
        </div>
        <div className="bg-lime/5 border border-lime/20 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-lime mb-1">Recommended Fix</div>
          <p className="text-xs text-muted leading-relaxed">{leak.fix}</p>
        </div>
      </div>
    </section>
  );
}

export default function LeaksPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-4xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Reference
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Leak Taxonomy</h1>
          <p className="text-sm text-muted">
            What RunLeak detects today, and what is on the roadmap. We do not mix the two.
          </p>
        </div>

        <section className="mb-12">
          <h2 className="text-lg font-bold mb-4">Trace shapes</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-5">
              <div className="text-[11px] font-mono text-lime mb-3 uppercase tracking-wider">
                ● Live
              </div>
              <ul className="space-y-2 text-sm">
                {liveTraceShapes.map((shape) => (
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
              <p className="mt-5 border-t border-[#1a1a1a] pt-4 text-xs text-muted leading-relaxed">
                These are trace-shape targets, not official integrations or live support.
              </p>
            </div>
          </div>
        </section>

        <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-lime" /> Live
        </h2>
        <div className="space-y-6 mb-12">
          {liveLeaks.map((leak) => (
            <LeakCard key={leak.name} leak={leak} live />
          ))}
        </div>

        <h2 className="text-lg font-bold mb-4 flex items-center gap-2 text-muted">
          <span className="w-2 h-2 rounded-full bg-muted" /> Roadmap
        </h2>
        <p className="text-xs text-muted mb-4">
          These detectors are not yet implemented. They are planned, not live.
        </p>
        <div className="space-y-6">
          {roadmapLeaks.map((leak) => (
            <LeakCard key={leak.name} leak={leak} live={false} />
          ))}
        </div>

        <div className="mt-12 text-center">
          <Link
            href="/clinic"
            className="inline-flex items-center gap-2 bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors"
          >
            Open Trace Clinic
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
