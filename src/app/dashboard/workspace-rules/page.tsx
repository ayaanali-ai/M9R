import Link from "next/link";
import { PageHeader } from "@/components/product/WorkspaceUI";
import WorkspaceRulesView from "@/components/product/WorkspaceRulesView";

/**
 * Workspace Rules — the persistent v5.1 ruleset (inside the product shell).
 *
 * The active instructions OathLock recommends carrying into future AI coding-
 * agent runs. Distinct from the legacy /dashboard/rules (leak-type guarding
 * rules); this is the GeneratedRule lifecycle promoted from Blackbox Reports.
 */
export default function WorkspaceRulesPage() {
  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Workspace Rules"
        description="The active instructions OathLock recommends carrying into future AI coding-agent runs. Promote, curate, and export them as your agents keep working."
        action={
          <Link href="/dashboard#quick-upload" className="product-secondary">
            Analyze a session
          </Link>
        }
      />
      <div className="mt-7">
        <WorkspaceRulesView />
      </div>
    </>
  );
}
