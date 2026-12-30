/** One campaign run per 15-minute slot. Confirm, resume, and a scheduled wake share this id. */
export const CAMPAIGN_RUN_EVENT = "campaigns/run.requested";
export const CAMPAIGN_WAIT_EVENT = "campaigns/wait.requested";
export const CAMPAIGN_TICK_MS = 15 * 60 * 1000;

export function campaignRunSlot(now: Date): number {
  return Math.floor(now.getTime() / CAMPAIGN_TICK_MS);
}

export function campaignRunEvent(tenantId: string, campaignId: string, now: Date) {
  return {
    id: `campaign-run-${campaignId}-${campaignRunSlot(now)}`,
    name: CAMPAIGN_RUN_EVENT,
    data: { tenantId, campaignId },
  };
}

/** Sleep until `at`, then start a run. The id collapses a second schedule for the same moment. */
export function campaignWaitEvent(tenantId: string, campaignId: string, at: string) {
  return {
    id: `campaign-wait-${campaignId}-${at}`,
    name: CAMPAIGN_WAIT_EVENT,
    data: { tenantId, campaignId, at },
  };
}

export const CAMPAIGN_REPLY_EVENT = "campaigns/reply.received";
export const CAMPAIGN_RECLASSIFY_EVENT = "campaigns/reply.reclassify";

/** Someone answered a campaign. Runs wait for a quiet moment, so a burst of messages is read together. */
export function campaignReplyEvent(tenantId: string, sendId: string, messageId: string) {
  return { id: `campaign-reply-${messageId}`, name: CAMPAIGN_REPLY_EVENT, data: { tenantId, sendId } };
}

/** The owner asked to classify again. Runs right away. */
export function campaignReclassifyEvent(tenantId: string, sendId: string) {
  return { name: CAMPAIGN_RECLASSIFY_EVENT, data: { tenantId, sendId } };
}
