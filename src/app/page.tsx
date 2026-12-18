import DesktopHome from "@/components/reference/DesktopHome";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

export default async function Home({ searchParams }: { searchParams: Promise<{ invite?: string | string[]; waitlist?: string | string[] }> }) {
  const params = await searchParams;
  const invite = Array.isArray(params.invite) ? params.invite[0] : params.invite;
  const token = invite?.trim() || null;
  const openWaitlist = (Array.isArray(params.waitlist) ? params.waitlist[0] : params.waitlist) !== undefined;
  return <DesktopHome configured={Boolean(getSupabasePublicConfig())} authNext={token ? `/invite/${encodeURIComponent(token)}` : undefined} openWaitlist={openWaitlist} />;
}
