import Logo from "@/components/Logo";

// Compact, screenshot-friendly proof card for the live Gemini run. Pure
// presentation of already-recorded values — no provider call, no estimation.
export default function LiveGeminiProofCard({
  provider = "Google Gemini",
  model = "gemini-2.5-flash-lite",
  modelCalls = "1 measured",
  tokens = "22 measured",
  cost = "unknown",
  energy = "unknown",
  rawPromptStored = "no",
  apiKeyStored = "no",
}: {
  provider?: string;
  model?: string;
  modelCalls?: string;
  tokens?: string;
  cost?: string;
  energy?: string;
  rawPromptStored?: string;
  apiKeyStored?: string;
}) {
  const stats: Array<{ label: string; value: string; tone?: "lime" | "muted" }> = [
    { label: "Provider", value: provider },
    { label: "Model", value: model },
    { label: "Model calls", value: modelCalls, tone: "lime" },
    { label: "Tokens", value: tokens, tone: "lime" },
    { label: "Cost", value: cost, tone: "muted" },
    { label: "Energy", value: energy, tone: "muted" },
    { label: "Raw prompt stored", value: rawPromptStored },
    { label: "API key stored", value: apiKeyStored },
  ];

  return (
    <div className="bg-gradient-to-b from-[#0f0f0f] to-[#0a0a0a] border border-[#222] rounded-2xl p-6 sm:p-8">
      <div className="flex items-center justify-between mb-5">
        <Logo size={24} />
        <span className="text-[10px] font-mono uppercase tracking-wider text-lime border border-lime/40 rounded px-2 py-0.5">
          Live proof
        </span>
      </div>

      <h2 className="text-2xl sm:text-3xl font-bold leading-tight mb-1">
        First real provider response into OathLock
      </h2>
      <p className="text-muted text-sm mb-6">
        1 Gemini call → recorded trace → normalized ledger → advisory policy check
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {stats.map((s) => (
          <div key={s.label} className="bg-[#111] border border-[#222] rounded-lg p-3">
            <div className="text-[10px] text-muted font-mono uppercase tracking-wider mb-1">
              {s.label}
            </div>
            <div
              className={`text-sm font-semibold ${
                s.tone === "lime"
                  ? "text-lime"
                  : s.tone === "muted"
                    ? "text-muted"
                    : "text-white"
              }`}
            >
              {s.value}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[#1a1a1a] pt-4">
        <span className="text-[11px] font-mono uppercase tracking-wider text-lime border border-lime/40 rounded px-2.5 py-1">
          Unknown stays unknown
        </span>
        <span className="text-[10px] text-muted font-mono">
          no cost · no energy · no key stored
        </span>
      </div>
    </div>
  );
}
