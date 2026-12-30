import { replyPausePhone } from "@/lib/channels/reply-pause";
import { prisma } from "@/lib/db";

/** How long a campaign message still decides how its replies are handled. */
export const OUTREACH_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** The campaign whose opener or reminder reached this phone last. Digits with country code. */
export async function latestCampaignSend(tenantId: string, phone: string) {
  if (!phone) return null;
  const rows = await prisma.campaignSend.findMany({
    where: { tenantId, phone, sentAt: { not: null }, status: { in: ["sending", "sent", "unknown"] } },
    orderBy: { sentAt: "desc" },
    take: 20,
    select: {
      id: true,
      sentAt: true,
      reminderSentAt: true,
      repliedAt: true,
      outcomeSource: true,
      campaign: { select: { agentReplies: true, replyOutcomes: true } },
    },
  });
  const last = (row: (typeof rows)[number]) => Math.max(row.sentAt?.getTime() ?? 0, row.reminderSentAt?.getTime() ?? 0);
  const latest = rows.reduce<(typeof rows)[number] | null>((best, row) => (!best || last(row) > last(best) ? row : best), null);
  return latest ? { ...latest, lastMessageAt: new Date(last(latest)) } : null;
}

export function inOutreachWindow(lastMessageAt: Date, now: Date): boolean {
  return now.getTime() - lastMessageAt.getTime() <= OUTREACH_WINDOW_MS;
}

/** True while the last campaign message to this phone came from a campaign with agent replies turned off. */
export async function isMutedByCampaign(tenantId: string, raw: string, now = new Date()): Promise<boolean> {
  const latest = await latestCampaignSend(tenantId, replyPausePhone(raw));
  return Boolean(latest && !latest.campaign.agentReplies && inOutreachWindow(latest.lastMessageAt, now));
}
