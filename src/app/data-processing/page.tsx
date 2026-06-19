import Nav from "@/components/Nav";
import Footer from "@/components/Footer";

export default function DataProcessingPage() {
  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-10">
          <div className="flex items-center gap-2 text-xs text-muted font-mono mb-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            Legal
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">Data Processing</h1>
        </div>

        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 mb-8">
          <p className="text-sm text-muted leading-relaxed mb-4">
            Enterprise data processing terms are available on request. We are happy to discuss
            specific contractual requirements for data processing agreements, including standard
            contractual clauses and data protection provisions.
          </p>
          <p className="text-sm text-muted leading-relaxed">
            A formal Data Processing Agreement (DPA) is coming soon. For immediate data processing
            questions or to request a custom agreement, contact{" "}
            <a href="mailto:security@runleak.dev" className="text-lime hover:underline">
              security@runleak.dev
            </a>
            .
          </p>
        </div>

        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
          <h2 className="font-semibold text-sm mb-3">How We Handle Data Today</h2>
          <ul className="space-y-3 text-sm text-muted">
            <li className="flex items-start gap-2">
              <span className="text-lime shrink-0 mt-0.5">—</span>
              <span>Uploaded traces are used only to generate the requested report.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-lime shrink-0 mt-0.5">—</span>
              <span>We do not train models on uploaded traces.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-lime shrink-0 mt-0.5">—</span>
              <span>Automatic secret redaction runs before any storage or processing.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-lime shrink-0 mt-0.5">—</span>
              <span>Users can delete uploaded runs at any time.</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-lime shrink-0 mt-0.5">—</span>
              <span>Data is encrypted in transit. Access controls follow least-privilege.</span>
            </li>
          </ul>
        </div>
      </main>
      <Footer />
    </div>
  );
}
