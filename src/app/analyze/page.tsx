import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import GuidedAnalyze from "@/components/product/GuidedAnalyze";

export const metadata = {
  title: "Analyze agent session · OathLock",
  description:
    "Paste or upload a Claude, Cursor, Codex, or other coding-agent session. OathLock finds repeat patterns, creates workspace rules, and checks whether future runs improve.",
};

export default function AnalyzePage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <div className="mb-7">
          <div className="mb-2 flex items-center gap-2 font-mono text-xs text-muted">
            <span className="h-2 w-2 rounded-full bg-lime" />
            Guided analyze
          </div>
          <h1 className="mb-2 text-3xl font-bold sm:text-4xl">Analyze agent session</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted">
            Paste or upload a Claude, Cursor, Codex, or other coding-agent session. OathLock finds
            repeat patterns, creates workspace rules, and checks whether future runs improve. It works
            beside your agent — there&apos;s nothing to install to get your first report.
          </p>
        </div>

        <GuidedAnalyze />
      </main>
      <Footer />
    </div>
  );
}
