import Link from "next/link";

const sections = [
  {
    title: "Product",
    links: [
      { href: "/", label: "How it works" },
      { href: "/find-run-log", label: "Find my run log" },
      { href: "/leaks", label: "Leak taxonomy" },
      { href: "/report/sample", label: "Sample report" },
      { href: "/demo", label: "Analyze an agent run" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/security", label: "Security" },
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
      { href: "/acceptable-use", label: "Acceptable Use" },
      { href: "/data-processing", label: "Data Processing" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "mailto:security@runleak.dev", label: "Contact" },
    ],
  },
];

export default function Footer() {
  return (
    <footer className="border-t border-[#1a1a1a] py-12 px-6">
      <div className="mx-auto max-w-6xl">
        <div className="grid sm:grid-cols-3 gap-8 mb-8">
          {sections.map((section) => (
            <div key={section.title}>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted mb-3">
                {section.title}
              </h4>
              <ul className="space-y-2">
                {section.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-muted hover:text-white transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-[#1a1a1a] pt-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <span className="text-sm font-semibold">
            <span className="text-lime">Run</span>Leak
          </span>
          <p className="text-xs text-muted text-center sm:text-left">
            Trace-level cost debugging for AI agents. Every finding includes evidence, not guesses.
          </p>
        </div>
      </div>
    </footer>
  );
}
