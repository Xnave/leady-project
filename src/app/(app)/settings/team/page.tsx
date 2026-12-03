import { TeamClient } from "@/components/TeamClient";
import { getUiLang } from "@/lib/cookies";
import { requirePermissionForPage } from "@/lib/tenant-role";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  await requirePermissionForPage("team");
  const copy = uiCopy(await getUiLang());
  return <TeamClient labels={copy.team} title={copy.page.teamTitle} blurb={copy.page.teamBlurb} />;
}
