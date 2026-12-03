import Link from "next/link";
import type { CSSProperties } from "react";
import { HomeDashboard } from "@/components/home/HomeDashboard";
import { SetupJourney } from "@/components/SetupJourney";
import { loadCapabilityInstances } from "@/lib/capability-instances";
import { prisma } from "@/lib/db";
import { getUiLang } from "@/lib/cookies";
import { localDateAndHour } from "@/lib/crm/digest";
import { loadHomeData } from "@/lib/crm/home";
import { loadWonLabel } from "@/lib/crm/won-label";
import { hasClientsScreen } from "@/lib/documents/clients-nav";
import { getClerkUser } from "@/lib/clerk-auth";
import { requireTenantIdForPage } from "@/lib/tenant";
import { actorHasPermission } from "@/lib/tenant-role";
import { fillUi, uiCopy, type UiCopy, type UiLang } from "@/lib/ui";

export const dynamic = "force-dynamic";

function locale(lang: UiLang): string {
  return lang === "he" ? "he-IL" : "en-GB";
}

function greeting(ui: UiCopy, hour: number): string {
  if (hour >= 5 && hour < 12) return ui.home.greetMorning;
  if (hour >= 12 && hour < 17) return ui.home.greetAfternoon;
  return ui.home.greetEvening;
}

export default async function HomePage() {
  const tenantId = await requireTenantIdForPage();
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const now = new Date();
  const [tenant, liveChannel, canSetup, canClients, wonLabel, instances, showClients, clerkUser] = await Promise.all([
    prisma.tenant.findFirst({ where: { id: tenantId }, select: { name: true, intro: true, timezone: true } }),
    prisma.channelConnection.findFirst({
      where: {
        tenantId,
        provider: "whatsapp",
        NOT: { providerAccountId: { startsWith: "demo-" } },
      },
      select: { id: true },
    }),
    actorHasPermission("setup"),
    actorHasPermission("clients"),
    loadWonLabel(tenantId, ui),
    loadCapabilityInstances(tenantId),
    hasClientsScreen(tenantId),
    getClerkUser(),
  ]);
  const tz = tenant?.timezone || "Asia/Jerusalem";
  const data = await loadHomeData({ tenantId, ui, lang, now, timeZone: tz });
  const needsSetup = !(tenant?.intro ?? "").trim();
  const hasChannel = Boolean(liveChannel);
  const setupIncomplete = needsSetup || !hasChannel;
  const { counts } = data;
  const caps = [...new Set(instances.filter((i) => i.enabled).map((i) => i.capabilityId))];
  const showUpcoming = caps.some((c) => c === "booking" || c === "reservations") || data.upcoming.length > 0;
  const upcomingTitle = (caps.length === 1 && ui.home.upcomingByCapability[caps[0]]) || ui.home.upcomingTitle;
  const showClientsNeeds = canClients && showClients && data.clientsNeedsCount > 0;

  const journey = [
    { href: "/onboard", label: ui.home.stepSetup, done: !needsSetup },
    { href: "/channels", label: ui.home.stepChannels, done: hasChannel },
    { href: "/demo", label: ui.home.stepChat, done: !needsSetup },
    { href: "/leads", label: ui.home.stepLeads, done: counts.all > 0, count: counts.needs },
  ];

  const cta =
    canSetup && !hasChannel
      ? { href: "/channels", label: ui.home.ctaConnect }
      : canSetup && needsSetup
        ? { href: "/onboard", label: ui.nav.setup }
        : null;

  const summary =
    counts.needs === 0
      ? ui.home.summaryClear
      : counts.needs === 1
        ? ui.home.summaryOne
        : fillUi(ui.home.summaryNeeds, { n: counts.needs });
  const today = new Intl.DateTimeFormat(locale(lang), {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: tz,
  }).format(now);
  const greetName =
    clerkUser?.firstName?.trim() ||
    clerkUser?.fullName?.trim()?.split(/\s+/)[0] ||
    null;

  return (
    <div className="home home-dashboard">
      <header className="home-hero" style={{ "--i": 0 } as CSSProperties}>
        <div className="home-hero-text">
          <p className="home-date">
            <span className="home-date-dot" aria-hidden="true" />
            {today}
          </p>
          <h1>
            {greeting(ui, localDateAndHour(now, tz).hour)}
            {greetName ? `, ${greetName}` : ""}
          </h1>
          <p className="home-summary">{summary}</p>
        </div>
        <div className="home-hero-actions">
          {cta ? (
            <Link href={cta.href} className="btn">
              {cta.label}
            </Link>
          ) : counts.needs > 0 ? (
            <Link href="/leads?tab=needs" className="btn">
              {ui.crm.tabs.needs}
            </Link>
          ) : null}
        </div>
      </header>

      {canSetup && setupIncomplete ? (
        <div className="home-reveal" style={{ "--i": 1 } as CSSProperties}>
          <SetupJourney ui={ui} steps={journey} />
        </div>
      ) : null}

      <HomeDashboard
        data={data}
        ui={ui}
        lang={lang}
        nowIso={now.toISOString()}
        tz={tz}
        wonLabel={wonLabel}
        showClientsNeeds={showClientsNeeds}
        showUpcoming={showUpcoming}
        upcomingTitle={upcomingTitle}
      />
    </div>
  );
}
