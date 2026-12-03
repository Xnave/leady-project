import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/PageHeader";
import { CampaignTemplates } from "@/components/campaigns/CampaignTemplates";
import { absTime } from "@/components/crm/format";
import { listCampaigns } from "@/lib/campaigns/manage";
import { templatePageAccess } from "@/lib/campaigns/page-data";
import { campaignSendWindow, nextCampaignPass } from "@/lib/campaigns/rules";
import { termsAccepted } from "@/lib/campaigns/settings";
import { footerPhone, tenantWhatsAppAccount } from "@/lib/campaigns/store";
import { whatsAppPaymentForTenant } from "@/lib/channels/whatsapp-payment";
import { DOCUMENT_REQUEST_BODY, DOCUMENT_REQUEST_EXAMPLES } from "@/lib/documents/request-template";
import { getUiLang } from "@/lib/cookies";
import { prisma } from "@/lib/db";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

/** Client campaigns add-on: campaigns (default) and templates tabs. */
export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ tab?: string; new?: string }> }) {
  const params = await searchParams;
  const tab = params.tab === "templates" ? "templates" : "campaigns";
  const { tenantId, settings } = await templatePageAccess();
  if (tab === "campaigns" && !settings.enabled) redirect("/campaigns?tab=templates");
  const documentTemplate = tab === "templates" && params.new === "documents";
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const run = ui.campaigns.run;

  const tabs = (
    <nav className="campaign-tabs" aria-label={ui.campaigns.title}>
      {settings.enabled ? (
        <Link href="/campaigns" className={tab === "campaigns" ? "active" : ""} aria-current={tab === "campaigns" ? "page" : undefined}>
          {run.tabs.campaigns}
        </Link>
      ) : null}
      <Link href="/campaigns?tab=templates" className={tab === "templates" ? "active" : ""} aria-current={tab === "templates" ? "page" : undefined}>
        {run.tabs.templates}
      </Link>
    </nav>
  );

  if (tab === "templates") {
    const [account, tenant, payment] = await Promise.all([
      tenantWhatsAppAccount(tenantId),
      prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      whatsAppPaymentForTenant(tenantId),
    ]);
    // Same number in "Sent from" and in the template footer that Meta receives.
    const phone = footerPhone(account);
    return (
      <div>
        <PageHeader title={ui.campaigns.title} blurb={ui.campaigns.blurb} />
        {tabs}
        <CampaignTemplates
          copy={ui.campaigns}
          lang={lang}
          initialTermsAccepted={termsAccepted(settings)}
          adPrefixEnabled={settings.adPrefixEnabled}
          business={{ name: tenant?.name ?? "", phone }}
          whatsappPhone={phone || null}
          paymentCopy={ui.whatsappPayment}
          initialPayment={payment}
          startCreating={documentTemplate}
          initialTitle={documentTemplate ? "איסוף מסמכים" : ""}
          initialLanguage={documentTemplate ? "he" : undefined}
          initialBody={documentTemplate ? DOCUMENT_REQUEST_BODY : ""}
          initialExamples={documentTemplate ? [...DOCUMENT_REQUEST_EXAMPLES] : []}
          requireDocumentList={documentTemplate}
        />
      </div>
    );
  }

  const campaigns = await listCampaigns(tenantId);
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } });
  const tz = tenant?.timezone || "Asia/Jerusalem";
  const now = new Date();
  return (
    <div>
      <PageHeader
        title={ui.campaigns.title}
        blurb={ui.campaigns.blurb}
        actions={
          termsAccepted(settings) ? (
            <Link href="/campaigns/new" className="btn">
              {run.newCampaign}
            </Link>
          ) : null
        }
      />
      {tabs}
      {!termsAccepted(settings) ? <p className="muted">{run.errors.terms_required}</p> : null}
      {campaigns.length === 0 ? (
        <div className="empty-state">
          <p>{run.listEmpty}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{run.cols.name}</th>
                <th>{run.cols.template}</th>
                <th>{run.cols.status}</th>
                <th>{run.cols.when}</th>
                <th>{run.cols.nextRun}</th>
                <th>{run.cols.sent}</th>
                <th>{run.cols.skipped}</th>
                <th>{run.cols.failed}</th>
                <th>{run.cols.edit}</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => {
                const next = nextCampaignPass(now, {
                  status: c.status,
                  scheduledAt: c.scheduledAt ? new Date(c.scheduledAt) : null,
                  tz,
                  window: campaignSendWindow(c.sendWindow),
                  dailyCeiling: c.waitReason === "daily_ceiling",
                });
                return (
                <tr key={c.id}>
                  <td>
                    <Link href={`/campaigns/${encodeURIComponent(c.id)}`}>{c.name}</Link>
                  </td>
                  <td className="muted">{c.templateTitle}</td>
                  <td>
                    <span className={`badge${c.status === "paused" ? " badge-warn" : ""}`}>
                      {run.statuses[c.status as keyof typeof run.statuses] ?? c.status}
                    </span>
                  </td>
                  <td className="muted">{c.scheduledAt ? absTime(c.scheduledAt, lang) : "-"}</td>
                  <td className="muted">{next ? absTime(next.toISOString(), lang) : run.detail.nextRunNone}</td>
                  <td>{c.metrics.sent}</td>
                  <td>{c.metrics.skipped}</td>
                  <td>{c.metrics.failed}</td>
                  <td>
                    {["draft", "paused", "scheduled", "sending"].includes(c.status) ? (
                      <Link
                        className="btn-secondary"
                        href={`/campaigns/${encodeURIComponent(c.id)}${c.status === "draft" ? "" : "?edit=1"}`}
                      >
                        {run.cols.edit}
                      </Link>
                    ) : (
                      run.detail.nextRunNone
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
