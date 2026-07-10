import { WalkthroughTrigger } from "@/components/product/DashboardWalkthrough";
import { PageHeader } from "@/components/product/WorkspaceUI";

const helpItems = [
  {
    question: "What is a Run Passport?",
    answer:
      "A Run Passport is a review record for an AI coding-agent session: active rules, submitted evidence, verification signals, redactions, and human review status.",
  },
  {
    question: "What evidence should I submit?",
    answer:
      "Approved/redacted evidence such as lint, test, build, diff, command output, or summaries that do not contain secrets.",
  },
  {
    question: "What rules should I create?",
    answer:
      "Rules that constrain agent behavior: do not touch unrelated files, do not claim tests passed without evidence, do not expand scope, and do not modify sensitive areas without approval.",
  },
  {
    question: "What does OathLock not prove?",
    answer:
      "OathLock does not prove code correctness, replace code review, or guarantee safety. It records rules, evidence, and review decisions before trust.",
  },
] as const;

export default function HelpPage() {
  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Help"
        description="How OathLock works, what to submit, and where the review boundary sits."
      />

      <section className="mt-7 rounded-lg border border-[color:var(--ol-border-default)] bg-[color:var(--ol-surface-2)] p-5 sm:p-6">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[color:var(--ol-accent)]">
          How OathLock works
        </p>
        <h2 className="mt-2 text-lg font-semibold tracking-tight text-zinc-100">
          Rules before the run. Evidence after the run.
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Follow the seeded flow from active repo rules through controlled handoff, approved evidence,
          a Run Passport, run comparison, and a human review decision.
        </p>
        <WalkthroughTrigger
          mode="reopened"
          tour="help-restart-walkthrough"
          className="mt-5 inline-flex items-center justify-center rounded-md bg-[color:var(--ol-accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:brightness-110"
        >
          Restart guided walkthrough
        </WalkthroughTrigger>
      </section>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {helpItems.map((item) => (
          <section
            key={item.question}
            className="rounded-lg border border-[color:var(--ol-border-subtle)] bg-[color:var(--ol-surface-2)] p-5"
          >
            <h2 className="text-sm font-semibold text-zinc-200">{item.question}</h2>
            <p className="mt-2 text-xs leading-6 text-zinc-500">{item.answer}</p>
          </section>
        ))}
      </div>

      <p className="mt-5 border-l-2 border-[color:var(--ol-accent)] bg-black/10 px-4 py-3 text-xs leading-6 text-zinc-500">
        OathLock records rules, evidence, and review decisions. It does not prove code correctness.
      </p>
    </>
  );
}
