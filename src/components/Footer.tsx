import Link from "next/link";
import SwornSeal from "@/components/SwornSeal";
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
      { href: "/bench", label: "Benchmarks" },
      { href: "/normalize", label: "Normalize trace" },
      { href: "/import", label: "Import log" },
      { href: "/compare", label: "Compare runs" },
      { href: "/trace-audit", label: "Custody audit" },
      { href: "/demo", label: "Demo" },
      { href: "/hackathon", label: "Hackathon showcase" },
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
    <footer className="lp-foot">
      <div className="lp-wrap">
        <div className="lp-foot-grid">
          {sections.map((section) => (
            <div key={section.title}>
              <h4 className="lp-foot-col-title">{section.title}</h4>
              <ul className="lp-links lp-foot-links">
                {section.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="lp-foot-in lp-foot-bottom">
          <div className="lp-foot-brandline">
            <SwornSeal animated={false} className="lp-brand-mark" />
            <span className="lp-copy">
              © {new Date().getFullYear()} OathLock — repo control plane for AI coding agents
            </span>
          </div>
          <p className="lp-copy lp-foot-note">
            Records, workspace rules, and agent access stay in one control surface.
          </p>
        </div>
      </div>
    </footer>
  );
}

