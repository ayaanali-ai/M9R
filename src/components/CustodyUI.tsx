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
  // Hardened status palette: live/active states in brand red, correlated in
  // steel, planned/claimed in muted gray. Classes live in globals.css (.lp-badge).
  const tones: Record<string, string> = {
    claimed: "lp-badge--claimed",
    observed: "lp-badge--live",
    correlated: "lp-badge--neutral",
    tamper: "lp-badge--danger",
    signed: "lp-badge--danger",
    attested: "lp-badge--danger",
    planned: "lp-badge--planned",
  };

  return <span className={`lp-badge ${tones[level]}`}>{children}</span>;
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
    <section className="lp-cap">
      <div className="lp-detector-head">
        <div>
          <div className="lp-detector-cat">{category}</div>
          <h3>{title}</h3>
        </div>
        <EvidenceBadge level={level}>{status}</EvidenceBadge>
      </div>
      <p>{children}</p>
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
    <section
      className="lp-doc"
      style={{
        borderColor: "var(--lp-oxblood-border)",
        background: "rgb(197 58 77 / 0.05)",
        display: "flex",
        flexWrap: "wrap",
        gap: 24,
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <div style={{ flex: "1 1 24rem", minWidth: 0 }}>
        <div className="lp-ph-eyebrow" style={{ marginBottom: 10 }}>
          <span className="lp-tick" aria-hidden />
          Audit offer
        </div>
        <h2
          style={{
            fontFamily: "var(--font-display), sans-serif",
            fontWeight: 600,
            fontSize: "clamp(20px, 3vw, 26px)",
            letterSpacing: "-0.02em",
            color: "var(--lp-ink)",
          }}
        >
          Request a forensic AI-agent audit
        </h2>
        <p style={{ marginTop: 10, maxWidth: "48ch", fontSize: 14, lineHeight: 1.6, color: "var(--lp-text)" }}>
          Send one anonymized trace/log. OathLock returns a Blackbox Report showing cost leaks,
          retry loops, model overkill, missing metadata, and what cannot be proven.
        </p>
      </div>
      <Link href="/trace-audit" className="lp-btn lp-btn-primary">
        Upload trace/log
      </Link>
    </section>
  );
}
