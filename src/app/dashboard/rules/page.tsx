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
        eyebrow="Reports"
        title="Report Rules"
        description="Detector-style controls created from individual report recommendations. For the persistent agent instructions OathLock carries into future runs, see Workspace Rules."
        action={
          <Link href="/dashboard/workspace-rules" className="product-secondary">
            Go to Workspace Rules
          </Link>
        }
      />
      <div className="mt-7">
        <RulesManager />
      </div>
    </>
  );
}
