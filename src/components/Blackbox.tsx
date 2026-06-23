// Forensic UI primitives for the OathLock Blackbox Report. Severe, control-room
// styling: crisp borders, mono labels, status pills. Muted crimson (the brand
// accent, exposed as the `lime` utility aliases) marks confirmed/proof states
// only. No gradients, glows, or lock/shield/chain clichés.
import type {
  ChainNode,
  ChainStatus,
  MissingEvidenceItem,
  ProofLevel,
  BlackboxFinding,
  CustodyControl,
} from "@/lib/chain-of-custody";
import { CHAIN_STATUS_META } from "@/lib/chain-of-custody";

// --- ReportHeader ----------------------------------------------------------
export function ReportHeader({
  status,
  evidenceLabel,
}: {
  status: string;
  evidenceLabel: string;
}) {
  return (
    <header className="border-b border-[#1a1a1a] pb-6">
      <div className="mb-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-muted">
        <span className="inline-block h-2 w-2 bg-lime" />
        Sample Blackbox Report · synthetic trace
      </div>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
        OathLock Blackbox Report
      </h1>
      <p className="mt-2 text-sm text-muted">
        Chain of custody for an autonomous AI run.
      </p>
      <div className="mt-5 flex flex-wrap gap-2 font-mono text-[11px] uppercase tracking-wider">
        <span className="inline-flex items-center gap-2 border border-lime/40 bg-lime/5 px-3 py-1.5 text-lime">
          <span className="inline-block h-1.5 w-1.5 bg-lime" />
          {status}
        </span>
        <span className="inline-flex items-center border border-white/20 bg-white/5 px-3 py-1.5 text-white">
          {evidenceLabel}
        </span>
      </div>
    </header>
  );
}

// --- MetricTile ------------------------------------------------------------
export function MetricTile({
  label,
  value,
  sub,
  tone = "default",
  mono,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "default" | "accent" | "muted";
  mono?: boolean;
}) {
  const valueColor =
    tone === "accent" ? "text-lime" : tone === "muted" ? "text-muted" : "text-white";
  return (
    <div className="border border-[#222] bg-[#111] p-4">
      <div className="font-mono text-[11px] uppercase tracking-wider text-muted">
        {label}
      </div>
      <div
        className={`mt-1 ${mono ? "font-mono text-sm" : "text-xl font-bold"} ${valueColor}`}
      >
        {value}
      </div>
      {sub ? <div className="mt-1 text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

// --- ChainStatus pill ------------------------------------------------------
function statusClasses(status: ChainStatus): string {
  const tone = CHAIN_STATUS_META[status].tone;
  if (tone === "confirmed") return "border-lime/50 bg-lime/5 text-lime";
  if (tone === "violation") return "border-red/40 bg-red/5 text-red";
  if (tone === "inferred") return "border-white/25 bg-white/5 text-white";
  return "border-zinc-700 bg-zinc-900/60 text-muted";
}

// --- ChainNode -------------------------------------------------------------
export function ChainNodeCard({ node, index }: { node: ChainNode; index: number }) {
  const dim = CHAIN_STATUS_META[node.status].tone === "neutral";
  return (
    <div
      className={`flex min-w-[150px] max-w-[170px] flex-col border bg-[#0d0d0d] p-3 ${
        dim ? "border-dashed border-[#262626]" : "border-[#262626]"
      }`}
    >
      <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-muted">
        <span>{String(index + 1).padStart(2, "0")}</span>
      </div>
      <div className={`text-sm font-semibold ${dim ? "text-muted" : "text-white"}`}>
        {node.label}
      </div>
      <span
        className={`mt-2 inline-flex w-fit border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${statusClasses(
          node.status,
        )}`}
      >
        {CHAIN_STATUS_META[node.status].label}
      </span>
      <p className="mt-2 text-[11px] leading-snug text-muted">
        {node.detail}
        {node.sample ? (
          <span className="ml-1 text-zinc-600">(sample)</span>
        ) : null}
      </p>
    </div>
  );
}

// --- ChainTimeline ---------------------------------------------------------
export function ChainTimeline({ nodes }: { nodes: ChainNode[] }) {
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <div className="flex min-w-max items-stretch gap-1.5">
        {nodes.map((node, i) => (
          <div key={node.id} className="flex items-stretch gap-1.5">
            <ChainNodeCard node={node} index={i} />
            {i < nodes.length - 1 ? (
              <div className="flex items-center self-center text-zinc-700" aria-hidden>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M6 3L11 8L6 13"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// --- ProofLevelBadge -------------------------------------------------------
export function ProofLevelBadge({ level }: { level: ProofLevel }) {
  return (
    <div
      className={`flex items-start gap-3 border p-3 ${
        level.reached ? "border-lime/40 bg-lime/5" : "border-[#222] bg-[#0d0d0d]"
      }`}
    >
      <span
        className={`mt-0.5 font-mono text-[11px] ${
          level.reached ? "text-lime" : "text-zinc-600"
        }`}
      >
        L{level.level}
      </span>
      <div>
        <div
          className={`text-sm font-semibold ${
            level.reached ? "text-white" : "text-muted"
          }`}
        >
          {level.name}
          {level.reached ? (
            <span className="ml-2 font-mono text-[10px] uppercase tracking-wider text-lime">
              reached
            </span>
          ) : (
            <span className="ml-2 font-mono text-[10px] uppercase tracking-wider text-zinc-600">
              not reached
            </span>
          )}
        </div>
        <div className="text-[11px] leading-snug text-muted">{level.description}</div>
      </div>
    </div>
  );
}

// --- FindingCard -----------------------------------------------------------
function severityClasses(severity: BlackboxFinding["severity"], live: boolean) {
  if (!live) return "border-zinc-700 bg-zinc-900/60 text-muted";
  if (severity === "high") return "border-lime/50 bg-lime/5 text-lime";
  if (severity === "medium") return "border-white/25 bg-white/5 text-white";
  return "border-zinc-700 bg-zinc-900/60 text-muted";
}

export function FindingCard({ finding }: { finding: BlackboxFinding }) {
  const live = finding.status === "live";
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    <section
      className={`border bg-[#0d0d0d] p-5 ${live ? "border-[#262626]" : "border-dashed border-[#222]"}`}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-muted">
            {live ? "Detector" : "Planned detector"}
          </div>
          <h3 className={`text-base font-semibold ${live ? "text-white" : "text-muted"}`}>
            {finding.detector}
          </h3>
        </div>
        <span
          className={`shrink-0 border px-2 py-1 font-mono text-[10px] uppercase tracking-wider ${severityClasses(
            finding.severity,
            live,
          )}`}
        >
          {live ? `${finding.severity} severity` : "planned"}
        </span>
      </div>

      <p className="text-sm leading-relaxed text-muted">{finding.summary}</p>

      <dl className="mt-4 space-y-3 text-sm">
        <Field label="Evidence">
          <ul className="list-inside list-disc space-y-0.5">
            {finding.evidence.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Field>
        <Field label="Affected steps / fields">
          <span className="font-mono text-xs">{finding.affected}</span>
        </Field>
        <Field label="Cost impact">
          {finding.costImpactUsd != null ? (
            <span className="font-mono text-xs text-lime">
              {usd(finding.costImpactUsd)} attributed waste
            </span>
          ) : (
            <span className="font-mono text-xs text-muted">not available</span>
          )}
        </Field>
        <Field label="Confidence">
          <span className="font-mono text-xs">{finding.confidence}</span>
        </Field>
        <Field label="Prevention">{finding.prevention}</Field>
        <Field label="Proof status">
          <span className="font-mono text-xs text-muted">{finding.proofStatus}</span>
        </Field>
      </dl>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-mono text-[11px] uppercase tracking-wider text-muted">
        {label}
      </dt>
      <dd className="mt-0.5 leading-relaxed text-muted">{children}</dd>
    </div>
  );
}

// --- MissingEvidencePanel --------------------------------------------------
export function MissingEvidencePanel({ items }: { items: MissingEvidenceItem[] }) {
  return (
    <section className="border border-[#1a1a1a] bg-[#0d0d0d] p-6">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <span className="inline-block h-2 w-2 bg-muted" />
        What this trace cannot prove yet
      </div>
      <p className="mb-5 text-xs text-muted">
        Stated plainly. These gaps are why the chain above is only partially
        reconstructed.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item.label} className="border border-[#222] bg-[#111] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <span className="font-mono text-[11px] text-zinc-600">✕</span>
              {item.label}
            </div>
            <p className="mt-1 text-[11px] leading-snug text-muted">{item.why}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// --- PreventionPlanList ----------------------------------------------------
export function PreventionPlanList({ controls }: { controls: CustodyControl[] }) {
  return (
    <ul className="space-y-2">
      {controls.map((c) => (
        <li
          key={c.text}
          className="flex items-start justify-between gap-3 border border-[#222] bg-[#111] p-3 text-sm"
        >
          <span className="text-muted">{c.text}</span>
          <span
            className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${
              c.kind === "advisory"
                ? "border-lime/40 text-lime"
                : "border-zinc-700 text-muted"
            }`}
          >
            {c.kind === "advisory" ? "advisory" : "planned"}
          </span>
        </li>
      ))}
    </ul>
  );
}
