import { inngest } from "@/inngest/client";
import { isProductionRuntime } from "@/lib/dev-auth-bypass";
import { prisma } from "@/lib/db";
import { finishCampaignRun, prepareCampaignRun, sendCampaignChunk } from "./engine";
import { campaignRunEvent } from "./run-event";
import { CHUNK_SIZE, runStepCeiling, summarizeRunTiming } from "./rules";

/** Minimum gap between manual Run-now kicks for the same campaign. */
export const CAMPAIGN_KICK_MIN_MS = 60_000;

export type CampaignKickError = "not_found" | "not_runnable" | "busy" | "too_soon";

/**
 * Atomically claim a kick: runnable status, no in-flight `sending` rows for the
 * tenant, and at least CAMPAIGN_KICK_MIN_MS since lastKickAt.
 */
export async function claimCampaignKick(
  tenantId: string,
  campaignId: string,
  now = new Date(),
): Promise<{ ok: true } | { error: CampaignKickError }> {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, tenantId },
    select: { status: true, lastKickAt: true },
  });
  if (!campaign) return { error: "not_found" };
  if (campaign.status !== "scheduled" && campaign.status !== "sending") return { error: "not_runnable" };

  // Only a claim mid-API-call blocks. Accepted rows stay `sending` until delivery webhooks.
  const inFlight = await prisma.campaignSend.count({
    where: { tenantId, status: "sending", providerConversationId: "" },
  });
  if (inFlight > 0) return { error: "busy" };

  if (campaign.lastKickAt && now.getTime() - campaign.lastKickAt.getTime() < CAMPAIGN_KICK_MIN_MS) {
    return { error: "too_soon" };
  }

  const updated = await prisma.campaign.updateMany({
    where: {
      id: campaignId,
      tenantId,
      status: { in: ["scheduled", "sending"] },
      OR: [{ lastKickAt: null }, { lastKickAt: { lte: new Date(now.getTime() - CAMPAIGN_KICK_MIN_MS) } }],
    },
    data: { lastKickAt: now },
  });
  if (updated.count === 0) return { error: "too_soon" };
  return { ok: true };
}

/** One full campaign pass without Inngest (local Sync-now style). */
export async function runCampaignInline(tenantId: string, campaignId: string) {
  const prep = await prepareCampaignRun(tenantId, campaignId);
  if (!prep.go) return { skipped: prep.reason as string };
  const started = Date.now();
  const steps = runStepCeiling(prep.budget);
  let left = prep.budget;
  let sent = 0;
  const timings: { elapsedMs: number; processMs: number; rows: number }[] = [];
  for (let i = 0; left > 0 && i < steps; i++) {
    const chunk = await sendCampaignChunk(tenantId, campaignId, Math.min(CHUNK_SIZE, left));
    sent += chunk.sent;
    timings.push({ elapsedMs: chunk.elapsedMs, processMs: chunk.processMs, rows: chunk.rows });
    left -= chunk.attempted + chunk.skipped;
    if ((chunk.queuedLeft === 0 && chunk.followUpsLeft === 0) || chunk.attempted + chunk.skipped === 0) break;
  }
  const status = await finishCampaignRun(tenantId, campaignId);
  await prisma.campaign.updateMany({
    where: { id: campaignId, tenantId },
    data: summarizeRunTiming(Date.now() - started, timings),
  });
  return { sent, status };
}

/**
 * Queue a campaign run on Inngest. Locally (no production runtime) run one pass
 * inline so the campaign page works without waiting on a cron/dev worker alone.
 */
export async function requestCampaignRun(
  tenantId: string,
  campaignId: string,
  now = new Date(),
): Promise<
  | { ok: true; queued: true }
  | { ok: true; queued: false; inline: true; sent?: number; status?: string; skipped?: string }
  | { error: CampaignKickError }
> {
  const claimed = await claimCampaignKick(tenantId, campaignId, now);
  if ("error" in claimed) return claimed;

  if (!isProductionRuntime()) {
    console.info(JSON.stringify({ msg: "campaigns.run_inline", tenantId, campaignId }));
    const result = await runCampaignInline(tenantId, campaignId);
    return { ok: true, queued: false, inline: true, ...result };
  }

  await inngest.send(campaignRunEvent(tenantId, campaignId, now));
  console.info(JSON.stringify({ msg: "campaigns.run_queued", tenantId, campaignId, worker: "inngest" }));
  return { ok: true, queued: true };
}
