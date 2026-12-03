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
