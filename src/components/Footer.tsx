import Link from "next/link";
import Logo from "@/components/Logo";
import { CONTACT_MAILTO } from "@/lib/contact";

const sections = [
  {
    title: "Product",
    links: [
      { href: "/", label: "Overview" },
      { href: "/agents", label: "Connect your agent" },
      { href: "/dashboard#quick-upload", label: "Upload a trace" },
      { href: "/rules", label: "Rules" },
      { href: "/improvement", label: "Improvement" },
      { href: "/detectors", label: "Detectors" },
      { href: "/report/sample", label: "Sample report" },
      { href: "/bench", label: "Benchmarks" },
      { href: "/normalize", label: "Normalize trace" },
      { href: "/import", label: "Import log" },
      { href: "/compare", label: "Compare runs" },
      { href: "/trace-audit", label: "Custody audit" },
      { href: "/demo", label: "Demo" },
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
      { href: CONTACT_MAILTO, label: "Security contact" },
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
          <Logo size={20} />
          <p className="text-xs text-muted text-center sm:text-left">
            The rule-quality &amp; provenance layer for AI coding agents. First run creates evidence; future runs get rules.
          </p>
        </div>
      </div>
    </footer>
  );
}

