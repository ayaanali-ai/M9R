import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

const leakTypes = [
  {
    name: "Repeated Context",
    definition:
      "Occurs when the same or highly similar context block is passed into multiple model calls instead of being summarized, cached, or referenced.",
    cost: "Every redundant pass of a large context block (system prompt, retrieved documents, tool outputs) multiplies input token costs linearly with each step.",
    detection:
      "Compare prompt segments across neighboring model calls. If a stable block above the token threshold appears repeatedly and contributes meaningful cost, flag it.",
    example:
      "An agent passes the same 18,420-token document summary to Steps 4, 5, 6, and 7 instead of caching after Step 3.",
    fix: "Summarize once, cache the summary, pass a reference ID, or reduce the context window for later steps.",
    severity: "high",
  },
  {
    name: "Model Overkill",
    definition:
      "Occurs when a simple or routine task (classification, extraction, formatting) is routed to an expensive frontier model.",
    cost: "Frontier models cost 10–30x more per token than smaller models for the same simple output.",
    detection:
      "Check if task type matches simple patterns (parse, classify, extract, format, search) and model is in the expensive tier (GPT-4o, Claude Opus, Gemini Ultra, o1).",
    example:
      "Every file classification step runs through GPT-4o instead of GPT-4o-mini, adding $0.37 per run.",
    fix: "Route simple tasks to smaller models. Set model routing rules by task type.",
    severity: "high",
  },
  {
    name: "Tool Output Bloat",
    definition:
      "Occurs when a tool returns far more data than the model needs for the current step.",
    cost: "Oversized tool outputs consume context window and are charged as input tokens for every subsequent model call.",
    detection:
      "Compare tool output size against the actual data used in the subsequent model prompt. Flag outputs that exceed expected size by a configurable ratio.",
    example:
      "A search tool returns 44,802 tokens of raw terminal output when only the exit code and error message were needed.",
    fix: "Set output size limits per tool. Truncate verbose returns. Use structured output schemas.",
    severity: "high",
  },
  {
    name: "Retry Loop",
    definition:
      "Occurs when a failed step triggers a full retry that re-runs the entire sequence rather than resuming from the failure point.",
    cost: "Full retries can double or triple run cost, especially when they re-invoke expensive model calls and tool executions.",
    detection:
      "Look for repeated identical or near-identical model call sequences within a short window. Flag chains where retry count exceeds 1.",
    example:
      "A tool timeout triggers a full re-plan + execution cycle, incurring $0.023 in repeated model calls.",
    fix: "Implement structured error handling with exponential backoff and partial retry at the step level.",
    severity: "medium",
  },
  {
    name: "Cache Miss",
    definition:
      "Occurs when the agent makes identical or semantically equivalent model requests without caching prior responses.",
    cost: "Every cache miss charges full inference cost for results that could have been served from cache at near-zero cost.",
    detection:
      "Compare recent model inputs (prompts + context) for exact or near-exact matches. Flag repeated requests with identical responses or inputs.",
    example:
      "An agent calls the same search endpoint three times with identical parameters within 30 seconds, incurring $0.018 in avoidable model calls.",
    fix: "Enable response caching for deterministic or repetitive requests. Use semantic caching for similar queries.",
    severity: "medium",
  },
  {
    name: "Duplicate Tool Call",
    definition:
      "Occurs when the same tool is called multiple times with the same or overlapping parameters within a single agent run.",
    cost: "Duplicate calls waste both tool execution cost and the input/output token cost of including the results in context.",
    detection:
      "Compare tool name, parameters, and timestamps across steps. Flag identical tool invocations within a proximity window.",
    example:
      "A code review agent calls read_file on the same module three times across different planning steps.",
    fix: "Cache tool results within a run. Check if a tool result is already available before re-invoking.",
    severity: "medium",
  },
  {
    name: "Planning Loop",
    definition:
      "Occurs when an agent repeatedly re-plans or reflects without making forward progress, consuming tokens on circular reasoning.",
    cost: "Each unnecessary planning step adds model call costs without contributing to the final output.",
    detection:
      "Look for recurring plan/reflect/re-plan patterns. Flag sequences where plan steps exceed a threshold without producing tool calls or outputs.",
    example:
      "An agent re-planned its approach three times before executing, adding $0.023 in overhead with no additional output.",
    fix: "Cap planning steps. Detect oscillation patterns. Require a tool call or output after N planning steps.",
    severity: "high",
  },
  {
    name: "Raw File Dump",
    definition:
      "Occurs when an agent loads an entire file or codebase dump into context when only a specific section is needed.",
    cost: "Large file dumps consume significant token budgets and are charged as input tokens for every subsequent model call.",
    detection:
      "Look for file reads or codebase queries that return more tokens than the threshold. Compare output size against actual usage in subsequent prompts.",
    example:
      "An agent dumps a 10,200-token source file into context when only the function signature and docstring were required.",
    fix: "Replace full file reads with targeted snippets, line-range reads, or tree-aware file summaries.",
    severity: "medium",
  },
  {
    name: "Unused Retrieval",
    definition:
      "Occurs when context is retrieved (from RAG, vector search, or document store) but never referenced in the model's output or subsequent reasoning.",
    cost: "Retrieved context is paid for twice: the retrieval cost and the input token cost of including it in the prompt, even if unused.",
    detection:
      "Compare retrieved context blocks against the model's final prompt and output. Flag content that appears in the context but not in the output.",
    example:
      "A RAG step retrieves 8,000 tokens of documentation, but the model never cites or uses any of it in the final answer.",
    fix: "Reduce retrieval top-K. Add relevance filtering. Only include retrieved chunks that actually inform the response.",
    severity: "low",
  },
];

function SevBadge({ sev }: { sev: string }) {
  const c =
    sev === "high"
      ? "bg-red/10 text-red border-red/30"
      : sev === "medium"
        ? "bg-yellow-900/20 text-yellow-400 border-yellow-400/30"
        : "bg-zinc-800/50 text-muted border-zinc-700";
  return (
    <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${c}`}>
      {sev}
    </span>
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
            Every cost-waste pattern RunLeak detects, why it costs money, how it is identified, and
            how to fix it.
          </p>
        </div>

        <div className="space-y-6">
          {leakTypes.map((leak) => (
            <section
              key={leak.name}
              className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl overflow-hidden"
            >
              <div className="border-b border-[#1a1a1a] px-6 py-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      leak.severity === "high"
                        ? "bg-red"
                        : leak.severity === "medium"
                          ? "bg-yellow-500"
                          : "bg-muted"
                    }`}
                  />
                  <h2 className="font-semibold text-sm">{leak.name}</h2>
                </div>
                <SevBadge sev={leak.severity} />
              </div>
              <div className="p-6 space-y-4">
                <div>
                  <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
                    Definition
                  </div>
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
                <div className="bg-red/5 border border-red/20 rounded-lg p-3.5">
                  <div className="text-[11px] font-mono text-red mb-1">Example</div>
                  <p className="text-xs text-muted leading-relaxed">{leak.example}</p>
                </div>
                <div className="bg-lime/5 border border-lime/20 rounded-lg p-3.5">
                  <div className="text-[11px] font-mono text-lime mb-1">Recommended Fix</div>
                  <p className="text-xs text-muted leading-relaxed">{leak.fix}</p>
                </div>
              </div>
            </section>
          ))}
        </div>

        <div className="mt-12 text-center">
          <Link
            href="/demo"
            className="inline-flex items-center gap-2 bg-lime text-black px-6 py-3 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors"
          >
            Analyze an agent run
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
