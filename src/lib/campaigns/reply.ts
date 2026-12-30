import { prisma } from "@/lib/db";
import { normalizeClientPhone } from "@/lib/client-sources/phone";
import { parseReplyOutcomes } from "./outcomes";
import { inOutreachWindow, latestCampaignSend } from "./outreach";
import { isStopReply } from "./rules";
import { campaignReplyEvent } from "./run-event";

/**
 * Any inbound from a campaign phone ends the follow-up sequence.
 * A whole-message stop word also writes a suppression, which the next send re-checks.
 * The reply itself belongs to the campaign that messaged this phone last.
 * Returns that recipient when the reply should be classified.
 */
export async function recordCampaignReply(
  tenantId: string,
  from: string,
  text: string,
  now = new Date(),
  leadId?: string,
): Promise<{ classifySendId: string } | null> {
  const normalized = normalizeClientPhone(from, "972");
  const phone = normalized.status === "ok" ? normalized.phone : from.replace(/\D/g, "");
  if (!phone) return null;
  if (isStopReply(text)) {
    const existing = await prisma.suppression.findFirst({ where: { tenantId, phone }, select: { id: true } });
    if (!existing) {
      await prisma.suppression.create({ data: { tenantId, phone, reason: "opt_out" } });
    }
  }
  await prisma.campaignSend.updateMany({
    where: { tenantId, phone, startedAt: null, status: "queued" },
    data: { startedAt: now, status: "skipped", skipReason: "open_conversation" },
  });
  await prisma.campaignSend.updateMany({
    where: { tenantId, phone, startedAt: null, status: { in: ["sending", "sent", "unknown"] } },
    data: { startedAt: now },
  });

  const latest = await latestCampaignSend(tenantId, phone);
  if (!latest) return null;
  // Past the window it is ordinary conversation again, so an old label stops holding the lead's stage.
  const inWindow = inOutreachWindow(latest.lastMessageAt, now);
  await prisma.campaignSend.updateMany({
    where: { id: latest.id, tenantId },
    data: { ...(inWindow || !latest.repliedAt ? { lastReplyAt: now } : {}), ...(latest.repliedAt ? {} : { repliedAt: now }), ...(leadId ? { leadId } : {}) },
  });
  const classify =
    latest.outcomeSource !== "manual" &&
    parseReplyOutcomes(latest.campaign.replyOutcomes).length > 0 &&
    inWindow;
  return classify ? { classifySendId: latest.id } : null;
}

/** For the inbound path: a reply must not fail the webhook, so nothing here throws. */
export async function safeRecordCampaignReply(
  tenantId: string,
  from: string,
  text: string,
  message: { id: string; leadId: string; at: Date },
): Promise<void> {
  try {
    const reply = await recordCampaignReply(tenantId, from, text, message.at, message.leadId);
    if (!reply) return;
    const { inngest } = await import("@/inngest/client");
    await inngest.send(campaignReplyEvent(tenantId, reply.classifySendId, message.id));
  } catch (err) {
    console.error("[campaigns] reply", err instanceof Error ? err.message : err);
  }
}
