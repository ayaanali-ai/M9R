import Link from "next/link";

export const custodyChain = [
  "Human",
  "Agent",
  "Identity",
  "Credential",
  "Model",
  "Tool",
  "Data",
  "Action",
  "Cost",
  "Policy",
  "Proof",
];

export function EvidenceBadge({
  children,
  level = "observed",
}: {
  children: React.ReactNode;
  level?: "claimed" | "observed" | "correlated" | "tamper" | "signed" | "attested" | "planned";
}) {
  const tones = {
    claimed: "border-zinc-700 text-muted bg-zinc-950",
    observed: "border-lime/40 text-lime bg-lime/5",
    correlated: "border-white/25 text-white bg-white/5",
    tamper: "border-red/35 text-red bg-red/5",
    signed: "border-red/35 text-red bg-red/5",
    attested: "border-red/35 text-red bg-red/5",
    planned: "border-zinc-700 text-muted bg-zinc-900/60",
  };

  return (
    <span className={`inline-flex rounded border px-2 py-1 text-[11px] font-mono uppercase tracking-wider ${tones[level]}`}>
      {children}
    </span>
  );
}

export function ChainStep({ index, label }: { index: number; label: string }) {
  return (
    <div className="min-w-28 border border-[#24201f] bg-[#0d0d0d] p-3">
      <div className="mb-2 font-mono text-[10px] text-muted">{String(index + 1).padStart(2, "0")}</div>
      <div className="text-sm font-semibold">{label}</div>
    </div>
  );
}

export function CustodyChain() {
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <div className="flex min-w-max items-stretch gap-2">
        {custodyChain.map((step, index) => (
          <ChainStep key={step} index={index} label={step} />
        ))}
      </div>
    </div>
  );
}

export function DetectorCard({
  title,
  category,
  status,
  children,
}: {
  title: string;
  category: string;
  status: "Live" | "Planned" | "Research";
  children: React.ReactNode;
}) {
  const level = status === "Live" ? "observed" : status === "Planned" ? "planned" : "claimed";
  return (
    <section className="border border-[#24201f] bg-[#0d0d0d] p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-muted">{category}</div>
          <h3 className="text-base font-semibold">{title}</h3>
        </div>
        <EvidenceBadge level={level}>{status}</EvidenceBadge>
      </div>
      <div className="text-sm leading-relaxed text-muted">{children}</div>
    </section>
  );
}

export function RiskFinding({
  title,
  status,
  children,
}: {
  title: string;
  status: "Live" | "Planned" | "Sample";
  children: React.ReactNode;
}) {
  return (
    <div className="border border-[#24201f] bg-[#111] p-4">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <EvidenceBadge level={status === "Live" ? "observed" : status === "Planned" ? "planned" : "claimed"}>
          {status}
        </EvidenceBadge>
      </div>
      <p className="text-xs leading-relaxed text-muted">{children}</p>
    </div>
  );
}

export function AuditCTA() {
  return (
    <section className="border border-red/25 bg-red/5 p-6">
      <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-red">Audit offer</div>
          <h2 className="text-2xl font-bold">Request a chain-of-custody audit</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Send us one anonymized agent trace or log. We return a chain-of-custody report showing
            where identity, model proof, data access, cost, or policy broke.
          </p>
        </div>
        <Link
          href="/trace-audit"
          className="inline-flex items-center justify-center rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
        >
          Request chain-of-custody audit
        </Link>
      </div>
    </section>
  );
}
