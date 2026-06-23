import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ImportAdapterPanel from "@/components/ImportAdapterPanel";

export default function ImportPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <div className="mb-8">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Import Adapters
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Import an AI coding log</h1>
          <p className="text-muted text-sm leading-relaxed max-w-2xl">
            Convert an existing AI coding-session log or summary — Claude Code, Codex,
            OpenCode, or a generic terminal log — into a normalized OathLock trace. Adapters add
            format-specific extraction on top of the manual normalizer. They do not record
            live, call any external model, or invent token/cost/energy numbers.
          </p>
        </div>

        <ImportAdapterPanel />

        <section className="mt-10 bg-[#111] border border-[#222] rounded-xl p-6">
          <div className="text-sm font-semibold mb-2">Two import modes</div>
          <p className="text-xs text-muted leading-relaxed">
            <span className="text-white">Log / Summary import</span> structures existing logs;
            exact token/cost/model-call fields stay <span className="font-mono">null</span>.{" "}
            <span className="text-white">Strict recorded session JSON</span> accepts a{" "}
            <span className="font-mono">runleak.recorded.v0</span> session and populates exact
            model-call, token, and cost fields from explicit per-call metadata only — energy
            stays unknown. This is still not a live recorder: you supply the recorded JSON. See
            the synthetic example at{" "}
            <span className="font-mono">examples/recorded-session.example.json</span> (or the
            “Load recorded-session example” button above).
          </p>
          <p className="text-xs text-muted leading-relaxed mt-3">
            Recorder Lite can generate this schema locally from explicitly supplied usage
            metadata — see{" "}
            <span className="font-mono">examples/recorder-lite-example.ts</span> (run{" "}
            <span className="font-mono">npm run example:recorder-lite</span>). It records only
            what you provide; it calls no models and estimates nothing.
          </p>
          <p className="text-xs text-muted leading-relaxed mt-3">
            Provider usage mappers prepare explicit OpenAI/Anthropic-style usage metadata for
            the recorded-session schema without estimating missing values.
          </p>
          <p className="text-xs text-muted leading-relaxed mt-3">
            Recorder Wrapper records user-provided callback metadata into{" "}
            <span className="font-mono">runleak.recorded.v0</span> without calling providers
            directly.
          </p>
          <p className="text-xs text-muted leading-relaxed mt-3">
            Anthropic-style wrapper prototype records explicit input/output token usage from
            user-supplied callbacks without importing the Anthropic SDK.
          </p>
          <p className="text-xs text-muted leading-relaxed mt-3">
            OpenAI-style wrapper prototype records explicit input/output/total token usage from
            user-supplied callbacks without importing the OpenAI SDK.
          </p>
        </section>

        <div className="mt-10 flex flex-wrap items-center gap-4 text-sm border-t border-[#1a1a1a] pt-6">
          <Link href="/normalize" className="text-lime hover:underline">
            Normalize freeform notes →
          </Link>
          <Link href="/compare" className="text-lime hover:underline">
            Compare two runs →
          </Link>
          <Link href="/bench" className="text-lime hover:underline">
            Benchmark Mode →
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
