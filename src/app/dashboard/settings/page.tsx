import { PageHeader } from "@/components/product/WorkspaceUI";
import SettingsView from "@/components/product/SettingsView";
import { createClient } from "@/lib/supabase/server";

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = supabase ? await supabase.auth.getUser() : { data: { user: null } };

  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        description="Account, billing, data, and preferences."
      />
      <div className="mt-7">
        <SettingsView email={user?.email ?? "—"} userId={user?.id ?? "—"} />
      </div>
    </>
  );
}
