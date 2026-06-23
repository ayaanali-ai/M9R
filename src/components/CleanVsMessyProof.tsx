import Link from "next/link";

// Compact evidence panel: the same analyzer over the official anonymized
// fixtures distinguishes a clean run from a messy one. Numbers are the verified
// analyzer results for examples/sample-traces/* and are intentionally hardcoded
// here as a static proof snapshot (not a live re-run).

type Sev = "low" | "medium" | "high";

const CLEAN: { type: string; sev: Sev }[] = [
  { type: "build_fix_loop", sev: "low" },
  { type: "repeated_tool_call", sev: "low" },
];

const MESSY: { type: string; sev: Sev }[] = [
  { type: "redundant_file_read", sev: "high" },
  { type: "build_fix_loop", sev: "high" },
  { type: "bloated_tool_output", sev: "low" },
  { type: "missing_usage_metadata", sev: "medium" },
  { type: "retry_spiral", sev: "high" },
  { type: "repeated_tool_call", sev: "medium" },
];

function SevBadge({ sev }: { sev: Sev }) {
  const tone =
    sev === "high"
      ? "border-lime/50 bg-lime/5 text-lime"
      : sev === "medium"
        ? "border-white/25 bg-white/5 text-white"
        : "border-zinc-700 bg-zinc-900/60 text-muted";
  return (
    <span className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${tone}`}>
      {sev}
    </span>
  );
}

function RunCard({
  label,
  count,
  findings,
}: {
  label: string;
  count: number;
  findings: { type: string; sev: Sev }[];
}) {
  return (
    <div className="border border-[#262626] bg-[#0d0d0d] p-4">
      <div className="mb-3 flex items-baseline justify-between">
        <span className="font-mono text-[11px] uppercase tracking-wider text-muted">{label}</span>
        <span className="text-2xl font-bold">{count}<span className="ml-1 text-xs font-normal text-muted">findings</span></span>
      </div>
      <ul className="space-y-1.5">
        {findings.map((f) => (
          <li
            key={f.type}
            className="flex items-center justify-between gap-2 border border-[#222] bg-[#111] px-3 py-1.5 font-mono text-xs text-muted"
          >
            <span>{f.type}</span>
            <SevBadge sev={f.sev} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function CleanVsMessyProof() {
  return (
    <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <span className="inline-block h-2 w-2 bg-lime" />
        Clean vs messy trace proof
      </div>
      <p className="mb-5 max-w-3xl text-sm leading-relaxed text-muted">
        Same analyzer. Same schema. Messy run produces materially more forensic
        findings.
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <RunCard label="Clean coding-agent run" count={2} findings={CLEAN} />
        <RunCard label="Messy coding-agent run" count={6} findings={MESSY} />
      </div>

      <ul className="mt-5 space-y-2 text-xs leading-relaxed text-muted">
        <li>JSON and JSONL fixtures produce identical findings.</li>
        <li>
          <span className="font-mono text-[11px] text-muted">model_overkill</span> did not fire
          because the trace lacked evidence of model-tier mismatch.
        </li>
        <li>Unavailable model/token/cost metadata is marked missing, not invented.</li>
        <li>These are anonymized representative coding-agent traces, not provider-signed telemetry.</li>
      </ul>

      <div className="mt-5 border-t border-[#1a1a1a] pt-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-semibold">Have a messy agent trace?</p>
          <Link
            href="/trace-audit"
            className="inline-flex w-fit items-center justify-center gap-2 rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
          >
            Request a forensic audit
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
        </div>
      </div>
    </section>
  );
}

