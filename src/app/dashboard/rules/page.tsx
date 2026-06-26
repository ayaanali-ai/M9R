import Link from "next/link";
import { PageHeader } from "@/components/product/WorkspaceUI";
import RulesManager from "@/components/product/RulesManager";

/**
 * Rules — the dashboard management section (inside the product shell).
 *
 * Persistent controls created from Blackbox Reports: a clean list with name,
 * description, and status, plus inline edit / activate / delete and a link back
 * to the source report. All behavior lives in <RulesManager/> so it stays in
 * sync with the standalone /rules editor.
 */
export default function DashboardRulesPage() {
  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Rules"
        description="Persistent controls created from report recommendations — edit, toggle, or remove them."
        action={
          <Link href="/dashboard#quick-upload" className="product-secondary">
            Generate a report
          </Link>
        }
      />
      <div className="mt-7">
        <RulesManager />
      </div>
    </>
  );
}
