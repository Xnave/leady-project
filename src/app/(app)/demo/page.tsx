import Link from "next/link";
import { ChannelBadge } from "@/components/ChannelBadge";
import { DemoChat } from "@/components/DemoChat";
import { DemoImpersonate } from "@/components/DemoImpersonate";
import { phoneFromDemoSender } from "@/lib/demo-phone";
import { LeadProfilePanel } from "@/components/LeadProfilePanel";
import { prisma } from "@/lib/db";
import { normalizeCatalogId } from "@/lib/flow/catalog";
import { isChatLanguage } from "@/lib/flow/locale";
import type { LeadFields, LeadSchema } from "@/lib/flow/types";
import { getUiLang } from "@/lib/cookies";
import { enrichInstagramLeadIdentity } from "@/lib/conversations";
import {
  formatPhoneDisplay,
  instagramProfileUrl,
  isDemoLead,
  leadDisplayName,
  leadInstagramUsername,
  whatsappChatUrl,
} from "@/lib/leads";
import { requireTenantIdForPage } from "@/lib/tenant";
import { actorHasPermission } from "@/lib/tenant-role";
import { convoStatusLabel } from "@/lib/ui/labels";
import { normalizePersona } from "@/lib/persona/validate";
import { personaSummary } from "@/components/persona/persona-draft";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

function formatWhen(d: Date, lang: string) {
  return d.toLocaleString(lang === "he" ? "he-IL" : "en-GB", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function DemoPage({
  searchParams,
}: {
  searchParams: Promise<{ leadId?: string; new?: string }>;
}) {
  const { leadId, new: startNew } = await searchParams;
  const tenantId = await requireTenantIdForPage();
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId } });
  const agent = await prisma.agent.findFirst({ where: { tenantId } });
  const leads = await prisma.lead.findMany({
    where: { tenantId, externalUserId: { startsWith: "demo-" } },
    orderBy: { updatedAt: "desc" },
    take: 30,
    include: {
      channel: true,
      conversations: {
        take: 1,
        orderBy: { updatedAt: "desc" },
        include: { messages: { take: 1, orderBy: { createdAt: "desc" } } },
      },
    },
  });
  let lead =
    leadId
      ? await prisma.lead.findFirst({
          where: { id: leadId, tenantId, externalUserId: { startsWith: "demo-" } },
          include: {
            channel: true,
            conversations: {
              include: { messages: { orderBy: { createdAt: "asc" } }, agent: true },
              orderBy: { updatedAt: "desc" },
              take: 1,
            },
          },
        })
      : null;
  if (lead?.channel.provider === "instagram") {
    const changed = await enrichInstagramLeadIdentity({ leadId: lead.id, tenantId });
    if (changed) {
      lead = await prisma.lead.findFirst({
        where: { id: lead.id, tenantId },
        include: {
          channel: true,
          conversations: {
            include: { messages: { orderBy: { createdAt: "asc" } }, agent: true },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      });
    }
  }
  const convo = lead?.conversations[0];
  const schema = (agent?.leadSchema ?? { fields: {} }) as LeadSchema;
  const crmFields = (lead?.fields as LeadFields) ?? {};
  const sessionFields = (convo?.session as LeadFields) ?? {};
  const fields = { ...crmFields, ...sessionFields };
  const igHandle =
    lead?.channel.provider === "instagram" ? leadInstagramUsername(fields) : "";
  const impersonated = lead ? phoneFromDemoSender(lead.externalUserId) : "";
  const phone =
    impersonated ||
    (fields.phone ? String(fields.phone) : "") ||
    (lead?.channel.provider === "whatsapp" ? lead.externalUserId : "");
  const waUrl = lead?.channel.provider === "whatsapp" ? whatsappChatUrl(phone) : "";
  const catalogId = normalizeCatalogId(agent?.catalogId);
  const catalogTitle = ui.catalog[catalogId]?.title ?? catalogId;
  const languageId =
    tenant?.chatLanguage && isChatLanguage(tenant.chatLanguage) ? tenant.chatLanguage : "multi";
  const languageTitle = ui.chatLanguage[languageId]?.title ?? languageId;
  const setupIncomplete = !(tenant?.intro ?? "").trim();
  const canEditAgent = await actorHasPermission("agent.edit");
  const canSetup = await actorHasPermission("setup");
  const personaChips = agent ? personaSummary(normalizePersona(agent.persona), ui.persona) : [];

  const chatLabels = {
    placeholder: ui.chat.placeholder,
    waitingHuman: ui.chat.waitingHuman,
    send: ui.common.send,
    sending: ui.common.sending,
    sendFailed: ui.chat.sendFailed,
    fileTooLarge: ui.chat.fileTooLarge,
    dropFile: ui.documentsUi.dropFile,
  };
  const threadLabels = {
    emptyThread: ui.chat.emptyThread,
    roles: ui.roles,
    today: ui.chat.today,
    yesterday: ui.chat.yesterday,
  };

  const composing = !lead && startNew === "1";

  return (
    <div className={`demo-page ${lead || composing ? "is-thread" : "is-list"}${composing ? " is-compose" : ""}`}>
      <p className="demo-banner">{ui.demo.banner}</p>
      <div className="demo-grid">
        <aside className="card demo-list">
          <h2>{ui.common.customers}</h2>
          <Link href="/demo?new=1" className="btn-secondary">
            {ui.common.newChat}
          </Link>
          <DemoImpersonate
            labels={{
              impersonate: ui.demo.impersonate,
              impersonatePhone: ui.demo.impersonatePhone,
              impersonateHint: ui.demo.impersonateHint,
              impersonateRecent: ui.demo.impersonateRecent,
              impersonateInvalid: ui.demo.impersonateInvalid,
              close: ui.common.close,
              sending: ui.common.sending,
            }}
          />
          <ul className="lead-list">
            {leads.map((item) => {
              const last = item.conversations[0]?.messages[0];
              return (
                <li key={item.id}>
                  <Link
                    href={`/demo?leadId=${item.id}`}
                    className={leadId === item.id ? "active" : undefined}
                  >
                    <div className="mailbox-item">
                      <span>
                        {leadDisplayName(item)}
                        {isDemoLead(item.externalUserId) ? (
                          <>
                            {" "}
                            <span className="badge badge-demo">{ui.common.demo}</span>
                          </>
                        ) : null}
                      </span>
                      {last ? <span className="snippet">{last.text}</span> : null}
                      <span className="meta">{formatWhen(item.updatedAt, lang)}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          {leads.length === 0 ? <p className="muted">{ui.demo.noLeadSelected}</p> : null}
        </aside>

        <section className="card chat-panel">
          <div className="chat-header">
            <div>
              <Link href="/demo" className="demo-back" aria-label={ui.common.customers}>
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                  <path
                    d="M15 6l-6 6 6 6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </Link>
              <div className="chat-header-copy">
                <h2>{lead ? leadDisplayName(lead) : (tenant?.name ?? ui.page.chatTitle)}</h2>
                <p className="muted">
                  {ui.demo.simulateAs}
                  {convo ? ` · ${convoStatusLabel(ui, convo.status)}` : ""} · {catalogTitle} ·{" "}
                  {languageTitle}
                </p>
              </div>
            </div>
            <div className="row-actions">
              {lead ? (
                <Link
                  href={`/leads/${lead.id}${convo ? `?c=${convo.id}` : ""}`}
                  className="btn-ghost"
                >
                  {ui.common.openLead}
                </Link>
              ) : null}
              {lead?.channel ? <ChannelBadge lang={lang} channel={lead.channel} /> : null}
            </div>
          </div>
          {canEditAgent && personaChips.length ? (
            <div className="demo-persona">
              <span>{ui.persona.liveStyle}:</span>
              {personaChips.map((c) => (
                <span key={c} className="demo-persona-chip">
                  {c}
                </span>
              ))}
              <Link href="/settings/agent">{ui.persona.changeStyle}</Link>
            </div>
          ) : null}
          {lead && convo ? (
            <>
              <DemoChat
                lang={lang}
                leadId={lead.id}
                from={lead.externalUserId}
                disabled={convo.status === "waiting_human"}
                leadName={leadDisplayName(lead)}
                initialMessages={convo.messages.map((m) => ({
                  id: m.id,
                  role: m.role,
                  text: m.text,
                  createdAt: m.createdAt,
                }))}
                composerLabels={chatLabels}
                threadLabels={threadLabels}
              />
              {convo.status === "waiting_human" ? (
                <p className="muted">
                  {ui.chat.pausedForHuman} <Link href="/leads?tab=needs">{ui.crm.tabs.needs}</Link>
                </p>
              ) : null}
            </>
          ) : (
            <>
              {canSetup && setupIncomplete ? (
                <p className="muted">
                  <Link href="/onboard">{ui.nav.setup}</Link>
                </p>
              ) : null}
              {composing ? null : <p className="muted">{ui.demo.noLeadSelected}</p>}
              <DemoChat
                lang={lang}
                composerLabels={chatLabels}
                threadLabels={threadLabels}
                initialMessages={[]}
              />
            </>
          )}
        </section>

        <aside className="stack demo-profile">
          {lead ? (
            <>
              <input id="demo-profile-open" type="checkbox" className="sr-only demo-profile-check" />
              <label htmlFor="demo-profile-open" className="demo-profile-toggle">
                {ui.demo.leadProfile}
              </label>
              <div className="demo-profile-body">
                <LeadProfilePanel
                  lang={lang}
                  ui={ui}
                  leadId={lead.id}
                  name={leadDisplayName(lead)}
                  phone={phone ? formatPhoneDisplay(phone) : undefined}
                  email={fields.email ? String(fields.email) : undefined}
                  intent={fields.intent ? String(fields.intent) : undefined}
                  status={lead.status}
                  stage={convo?.flowState}
                  convoStatus={convo?.status}
                  isDemo={isDemoLead(lead.externalUserId)}
                  channel={lead.channel}
                  waitingHuman={convo?.status === "waiting_human"}
                  instagramHandle={igHandle || undefined}
                  instagramUrl={instagramProfileUrl(igHandle) || undefined}
                  whatsappUrl={waUrl || undefined}
                  schema={schema}
                  fields={fields}
                  conversationId={convo?.id}
                />
              </div>
            </>
          ) : (
            <div className="card demo-sidebar-agent">
              <h2>{ui.demo.agentContext}</h2>
              <p className="muted">
                {ui.chat.flowLabel}: {catalogTitle} · {ui.chat.languageLabel}: {languageTitle}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
