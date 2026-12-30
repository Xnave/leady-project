import { CampaignEditor } from "@/components/campaigns/CampaignEditor";
import { campaignPageAccess, editorData, pickedLeadIds } from "@/lib/campaigns/page-data";
import { termsAccepted } from "@/lib/campaigns/settings";
import { getUiLang } from "@/lib/cookies";
import { uiCopy } from "@/lib/ui";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<{ leads?: string }> }) {
  const { tenantId, settings } = await campaignPageAccess();
  if (!termsAccepted(settings)) redirect("/campaigns?tab=templates");
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const leadIds = await pickedLeadIds(tenantId, (await searchParams).leads);
  const data = await editorData(tenantId, lang, leadIds);

  return (
    <CampaignEditor copy={ui.campaigns.run} stages={ui.crm.stages} lang={lang} data={data} pickedLeadIds={leadIds} initial={null} />
  );
}
