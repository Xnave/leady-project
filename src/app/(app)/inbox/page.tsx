import { Suspense } from "react";
import { MailboxScreen } from "@/components/mailbox/MailboxScreen";
import { loadMailbox } from "@/lib/crm/mailbox";
import { getUiLang } from "@/lib/cookies";
import { requireTenantIdForPage } from "@/lib/tenant";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ leadId?: string; tab?: string; q?: string; ch?: string }>;
}) {
  const sp = await searchParams;
  const tenantId = await requireTenantIdForPage();
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const tab = sp.tab === "unread" ? "unread" : "all";
  const channel = sp.ch === "whatsapp" || sp.ch === "instagram" ? sp.ch : null;

  const data = await loadMailbox({
    tenantId,
    ui,
    lang,
    leadId: sp.leadId,
    tab,
    q: sp.q,
    channel,
  });

  return (
    <Suspense fallback={null}>
      <MailboxScreen
        initialThreads={data.threads}
        initialCounts={data.counts}
        initialSelected={data.selected}
        ui={ui}
        lang={lang}
      />
    </Suspense>
  );
}
