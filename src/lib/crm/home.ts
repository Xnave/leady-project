/**
 * Data for the home dashboard: the "needs you" queue, the pipeline, upcoming
 * requests, the last week's activity, the latest conversations, agent snapshot,
 * and UI-only message usage. Demo leads are left out everywhere, matching the
 * leads list's default.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { countClientsNeedingYou } from "@/lib/documents/clients-nav";
import { CLIENT_TASK_REASONS } from "@/lib/documents/review-task";
import { leadDisplayName } from "@/lib/leads";
import { normalizePersona } from "@/lib/persona/validate";
import type { PresetId } from "@/lib/persona/types";
import { loadPlanUsage, type PlanUsage } from "@/lib/plan-usage";
import { requestHeadline } from "@/lib/request-view";
import type { UiCopy, UiLang } from "@/lib/ui";
import { toRequestRow, type CrmCounts, type LeadRowDTO } from "./view";
import { loadLeadRows } from "./view-rows";

const DAY_MS = 86_400_000;
const NOT_DEMO: Prisma.LeadWhereInput = { NOT: { externalUserId: { startsWith: "demo-" } } };

function isLiveChannel(ch: { providerAccountId: string; providerExternalId: string | null }) {
  return (
    !ch.providerAccountId.startsWith("demo-") &&
    !String(ch.providerExternalId ?? "").startsWith("local-")
  );
}

function personaStyleLabel(presetId: PresetId, ui: UiCopy): string {
  if (presetId === "custom") return ui.persona.customBadge;
  return ui.persona.presets[presetId]?.name ?? ui.persona.customBadge;
}

export type HomeUpcoming = {
  id: string;
  leadId: string;
  name: string;
  headline: string;
  timeText: string;
  startAt: string;
  endAt: string | null;
  status: "pending" | "approved";
};

export type HomeRecent = {
  id: string;
  name: string;
  channel: string;
  at: string;
  lastRole: string;
  lastText: string;
  unread: boolean;
};

export type HomeChannelStatus = {
  provider: "whatsapp" | "instagram" | "facebook";
  connected: boolean;
};

export type HomeAgent = {
  /** Agent display / persona name (may be empty). */
  name: string;
  repliesEnabled: boolean;
  /** True when at least one live (non-demo) channel is connected. */
  channelsLive: boolean;
  channels: HomeChannelStatus[];
  persona: {
    styleLabel: string;
    gender: string;
    tone: string;
    length: string;
  };
};

export type HomeClientNeed = {
  leadId: string;
  name: string;
  reason: string;
  at: string;
};

export type HomeActivityDay = {
  /** YYYY-MM-DD in the tenant timezone (current period). */
  key: string;
  /** Axis label (weekday short, or day-of-month for month view). */
  label: string;
  /** New leads on this day in the current period. */
  current: number;
  /** New leads on the matching day in the previous period. */
  prior: number;
};

export type HomeActivityPeriod = {
  days: HomeActivityDay[];
  /** Leads currently in an active pipeline stage. */
  inProgress: number;
  /** New-leads change vs the previous period (percent). Null when prior was 0. */
  changePct: number | null;
};

export type HomeData = {
  needs: LeadRowDTO[];
  counts: CrmCounts;
  week: { newLeads: number; agentReplies: number; won: number; handoffs: number };
  /** Last 7 local days — default chart. */
  activityWeek: HomeActivityPeriod;
  /** Last 30 local days. */
  activityMonth: HomeActivityPeriod;
  /** @deprecated prefer activityWeek — kept for callers that still read `.activity`. */
  activity: HomeActivityDay[];
  upcoming: HomeUpcoming[];
  recent: HomeRecent[];
  /** Leads shown above that have a document file: their rows open it on the Clients screen. */
  clientFileIds: string[];
  agent: HomeAgent | null;
  messageUsage: PlanUsage;
  clientsNeeds: HomeClientNeed[];
  clientsNeedsCount: number;
};

function dayKeyInTz(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function countByDayKey(dates: Date[], timeZone: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const at of dates) {
    const key = dayKeyInTz(at, timeZone);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

function buildActivityDays(o: {
  now: Date;
  timeZone: string;
  lang: UiLang;
  dayCount: number;
  created: Date[];
}): HomeActivityDay[] {
  const locale = o.lang === "he" ? "he-IL" : "en-GB";
  const weekday = new Intl.DateTimeFormat(locale, { timeZone: o.timeZone, weekday: "short" });
  const dayOfMonth = new Intl.DateTimeFormat(locale, { timeZone: o.timeZone, day: "numeric" });
  const byDay = countByDayKey(o.created, o.timeZone);
  const days: HomeActivityDay[] = [];
  for (let i = o.dayCount - 1; i >= 0; i--) {
    const tip = new Date(o.now.getTime() - i * DAY_MS);
    const priorTip = new Date(o.now.getTime() - (i + o.dayCount) * DAY_MS);
    const key = dayKeyInTz(tip, o.timeZone);
    const priorKey = dayKeyInTz(priorTip, o.timeZone);
    const label = o.dayCount <= 7 ? weekday.format(tip) : dayOfMonth.format(tip);
    days.push({
      key,
      label,
      current: byDay.get(key) ?? 0,
      prior: byDay.get(priorKey) ?? 0,
    });
  }
  return days;
}

function activityPeriod(days: HomeActivityDay[], counts: CrmCounts): HomeActivityPeriod {
  const currentTotal = days.reduce((sum, d) => sum + d.current, 0);
  const priorTotal = days.reduce((sum, d) => sum + d.prior, 0);
  const changePct =
    priorTotal > 0 ? Math.round(((currentTotal - priorTotal) / priorTotal) * 1000) / 10 : currentTotal > 0 ? 100 : null;
  return { days, inProgress: counts.active, changePct };
}

export async function loadHomeData(o: {
  tenantId: string;
  ui: UiCopy;
  lang: UiLang;
  now?: Date;
  timeZone?: string;
}): Promise<HomeData> {
  const now = o.now ?? new Date();
  const timeZone = o.timeZone || "Asia/Jerusalem";
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  /** Two months of creates so month view can compare to the prior 30 days. */
  const compareFrom = new Date(now.getTime() - 60 * DAY_MS);
  // Keep a booking that started a moment ago on the list while it is still happening.
  const upcomingFrom = new Date(now.getTime() - 2 * 3_600_000);
  const { tenantId } = o;

  const [
    queue,
    newLeads,
    agentReplies,
    won,
    handoffs,
    requests,
    recentLeads,
    agentRow,
    tenantRow,
    messageUsage,
    clientTasks,
    clientsNeedsCount,
    createdAtCompare,
    channelRows,
  ] = await Promise.all([
    loadLeadRows({ tenantId, tab: "needs", showDemo: false, page: 1, pageSize: 5, ui: o.ui, lang: o.lang }),
    prisma.lead.count({ where: { tenantId, ...NOT_DEMO, createdAt: { gte: weekAgo } } }),
    prisma.message.count({
      where: { tenantId, role: "agent", createdAt: { gte: weekAgo }, conversation: { lead: NOT_DEMO } },
    }),
    prisma.leadStageEvent.count({ where: { tenantId, to: "won", createdAt: { gte: weekAgo }, lead: NOT_DEMO } }),
    prisma.hitlTask.count({ where: { tenantId, createdAt: { gte: weekAgo }, lead: NOT_DEMO } }),
    prisma.request.findMany({
      where: { tenantId, status: { in: ["pending", "approved"] }, startAt: { gte: upcomingFrom }, lead: NOT_DEMO },
      orderBy: { startAt: "asc" },
      take: 5,
      include: { lead: { select: { displayName: true, externalUserId: true, fields: true } } },
    }),
    prisma.lead.findMany({
      where: { tenantId, ...NOT_DEMO, lastLeadMessageAt: { not: null } },
      orderBy: { lastLeadMessageAt: "desc" },
      take: 5,
      select: {
        id: true,
        displayName: true,
        externalUserId: true,
        fields: true,
        adminUnread: true,
        lastLeadMessageAt: true,
        channel: { select: { provider: true } },
        conversations: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { messages: { orderBy: { createdAt: "desc" }, take: 1, select: { role: true, text: true, createdAt: true } } },
        },
      },
    }),
    prisma.agent.findFirst({ where: { tenantId }, select: { name: true, persona: true } }),
    prisma.tenant.findFirst({ where: { id: tenantId }, select: { agentRepliesEnabled: true } }),
    loadPlanUsage(tenantId),
    prisma.hitlTask.findMany({
      where: {
        tenantId,
        status: "open",
        reason: { in: [...CLIENT_TASK_REASONS] },
        lead: NOT_DEMO,
      },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: {
        leadId: true,
        reason: true,
        createdAt: true,
        lead: { select: { displayName: true, externalUserId: true, fields: true } },
      },
    }),
    countClientsNeedingYou(tenantId),
    prisma.lead.findMany({
      where: { tenantId, ...NOT_DEMO, createdAt: { gte: compareFrom } },
      select: { createdAt: true },
    }),
    prisma.channelConnection.findMany({
      where: { tenantId, provider: { in: ["whatsapp", "instagram"] } },
      select: { provider: true, providerAccountId: true, providerExternalId: true },
    }),
  ]);

  const upcoming: HomeUpcoming[] = requests
    .filter((r): r is typeof r & { startAt: Date } => r.startAt != null)
    .map((r) => ({
      id: r.id,
      leadId: r.leadId,
      name: r.contactName.trim() || leadDisplayName(r.lead),
      headline: requestHeadline(toRequestRow(r)) ?? "",
      timeText: r.timeText.trim(),
      startAt: r.startAt.toISOString(),
      endAt: r.endAt?.toISOString() ?? null,
      status: r.status === "approved" ? "approved" : "pending",
    }));

  const recent: HomeRecent[] = recentLeads.map((l) => {
    const last = l.conversations[0]?.messages[0];
    return {
      id: l.id,
      name: leadDisplayName(l),
      channel: l.channel.provider,
      at: (last?.createdAt ?? l.lastLeadMessageAt ?? now).toISOString(),
      lastRole: last?.role ?? "lead",
      lastText: (last?.text ?? "").replace(/\s+/g, " ").trim(),
      unread: l.adminUnread,
    };
  });

  const clientsNeeds: HomeClientNeed[] = [];
  const seenClientLeads = new Set<string>();
  for (const t of clientTasks) {
    if (seenClientLeads.has(t.leadId)) continue;
    seenClientLeads.add(t.leadId);
    clientsNeeds.push({
      leadId: t.leadId,
      name: leadDisplayName(t.lead),
      reason: t.reason,
      at: t.createdAt.toISOString(),
    });
    if (clientsNeeds.length >= 3) break;
  }

  const shownIds = [
    ...new Set([
      ...queue.rows.map((r) => r.id),
      ...upcoming.map((u) => u.leadId),
      ...recent.map((r) => r.id),
      ...clientsNeeds.map((c) => c.leadId),
    ]),
  ];
  const files = shownIds.length
    ? await prisma.dossier.findMany({ where: { tenantId, leadId: { in: shownIds } }, select: { leadId: true }, distinct: ["leadId"] })
    : [];

  const createdDates = createdAtCompare.map((r) => r.createdAt);
  const activityWeekDays = buildActivityDays({
    now,
    timeZone,
    lang: o.lang,
    dayCount: 7,
    created: createdDates,
  });
  const activityMonthDays = buildActivityDays({
    now,
    timeZone,
    lang: o.lang,
    dayCount: 30,
    created: createdDates,
  });
  const activityWeek = activityPeriod(activityWeekDays, queue.counts);
  const activityMonth = activityPeriod(activityMonthDays, queue.counts);

  const waLive = channelRows.some((ch) => ch.provider === "whatsapp" && isLiveChannel(ch));
  const igLive = channelRows.some((ch) => ch.provider === "instagram" && isLiveChannel(ch));
  const fbLive = channelRows.some((ch) => ch.provider === "facebook" && isLiveChannel(ch));
  const channels: HomeChannelStatus[] = [
    { provider: "whatsapp", connected: waLive },
    { provider: "instagram", connected: igLive },
    { provider: "facebook", connected: fbLive },
  ];

  const persona = normalizePersona(agentRow?.persona);
  const agent: HomeAgent | null = agentRow
    ? {
        name: persona.agentName.trim() || agentRow.name?.trim() || "",
        repliesEnabled: tenantRow?.agentRepliesEnabled !== false,
        channelsLive: waLive || igLive || fbLive,
        channels,
        persona: {
          styleLabel: personaStyleLabel(persona.presetId, o.ui),
          gender: o.ui.persona.genderOptions[persona.gender],
          tone: o.ui.persona.toneOptions[persona.tone],
          length: o.ui.persona.lengthOptions[persona.length],
        },
      }
    : null;

  return {
    needs: queue.rows,
    counts: queue.counts,
    week: { newLeads, agentReplies, won, handoffs },
    activityWeek,
    activityMonth,
    activity: activityWeekDays,
    upcoming,
    recent,
    clientFileIds: files.map((f) => f.leadId),
    agent,
    messageUsage,
    clientsNeeds,
    clientsNeedsCount,
  };
}
