import { prisma } from "@/lib/db";
import { packWaSendError, type ZernioMessageFailed } from "./whatsapp-send-errors";

/** Park a sending campaign once the queue is empty (waiting_for_clients / done / follow-up). */
async function maybeFinishAfterDelivery(rows: { tenantId: string; campaignId: string }[]): Promise<void> {
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.tenantId}:${row.campaignId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const live = await prisma.campaign.findFirst({
      where: { id: row.campaignId, tenantId: row.tenantId },
      select: { status: true },
    });
    if (live?.status !== "sending") continue;
    const { finishCampaignRun } = await import("./engine");
    await finishCampaignRun(row.tenantId, row.campaignId);
  }
}

/**
 * Mark campaign sends that were accepted by Zernio but failed to deliver
 * (`message.failed`). Matches on providerConversationId while still `sending`.
 */
export async function applyCampaignDeliveryFailure(event: ZernioMessageFailed): Promise<number> {
  const error = packWaSendError(event.code, event.message);
  const rows = await prisma.campaignSend.findMany({
    where: {
      providerConversationId: event.conversationId,
      status: { in: ["sent", "sending"] },
    },
    select: { id: true, tenantId: true, campaignId: true },
  });
  if (!rows.length) return 0;

  let ids = rows.map((r) => r.id);
  if (event.accountId) {
    const scoped = await prisma.campaignSend.findMany({
      where: {
        id: { in: ids },
        campaign: { template: { accountId: event.accountId } },
      },
      select: { id: true },
    });
    // Wrong/stale accountId must not fall through to every conversation match.
    if (!scoped.length) return 0;
    ids = scoped.map((r) => r.id);
  }

  const result = await prisma.campaignSend.updateMany({
    where: { id: { in: ids }, status: { in: ["sent", "sending"] } },
    data: { status: "failed", error },
  });
  if (result.count) {
    console.log(
      JSON.stringify({
        msg: "campaigns.delivery_failed",
        conversationId: event.conversationId,
        accountId: event.accountId || null,
        code: event.code,
        updated: result.count,
      }),
    );
    await maybeFinishAfterDelivery(rows.filter((r) => ids.includes(r.id)));
  }
  return result.count;
}

export type ZernioMessageDelivered = {
  conversationId: string;
  accountId: string;
};

/**
 * Confirm delivery (`message.delivered`): flip accepted `sending` rows to `sent`
 * and attach the campaign opener to the lead thread when needed.
 */
export async function applyCampaignDeliverySuccess(event: ZernioMessageDelivered): Promise<number> {
  const rows = await prisma.campaignSend.findMany({
    where: {
      providerConversationId: event.conversationId,
      status: "sending",
    },
    select: {
      id: true,
      tenantId: true,
      campaignId: true,
      phone: true,
      name: true,
      contactId: true,
      leadId: true,
      threadRecordedAt: true,
      sentAt: true,
      params: true,
    },
  });
  if (!rows.length) return 0;

  let ids = rows.map((r) => r.id);
  if (event.accountId) {
    const scoped = await prisma.campaignSend.findMany({
      where: {
        id: { in: ids },
        campaign: { template: { accountId: event.accountId } },
      },
      select: { id: true },
    });
    // Wrong/stale accountId must not fall through to every conversation match.
    if (!scoped.length) return 0;
    ids = scoped.map((r) => r.id);
  }

  const result = await prisma.campaignSend.updateMany({
    where: { id: { in: ids }, status: "sending" },
    data: { status: "sent", error: "" },
  });
  if (!result.count) return 0;

  console.log(
    JSON.stringify({
      msg: "campaigns.delivery_confirmed",
      conversationId: event.conversationId,
      accountId: event.accountId || null,
      updated: result.count,
    }),
  );

  const confirmed = rows.filter((r) => ids.includes(r.id) && !r.threadRecordedAt);
  if (confirmed.length) {
    const { ensureCampaignThread, sentParams } = await import("./engine");
    const { previewText } = await import("./templates");
    for (const row of confirmed) {
      try {
        const campaign = await prisma.campaign.findFirst({
          where: { id: row.campaignId, tenantId: row.tenantId },
          include: { template: { select: { text: true } } },
        });
        if (!campaign) continue;
        await ensureCampaignThread(row.tenantId, row, previewText(campaign.template.text ?? "", sentParams(row.params)));
      } catch (err) {
        console.error("[campaigns] thread", err instanceof Error ? err.message : err);
      }
    }
  }

  await maybeFinishAfterDelivery(rows.filter((r) => ids.includes(r.id)));
  return result.count;
}
