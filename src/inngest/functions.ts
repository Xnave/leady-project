import type { GetStepTools } from "inngest";
import type { CampaignWakeReason } from "@/lib/campaigns/engine";
import { inngest } from "./client";
import { cronStep } from "./db-down";
import { runTurnNow, sendAndSave, type NudgeRequestedEvent } from "@/lib/flow/run-turn";
import { loadTurnContext } from "@/lib/conversations";
import { agentRepliesAllowed } from "@/lib/flow/agent-replies";
import { isMutedByCampaign } from "@/lib/campaigns/outreach";
import { isReplyPaused } from "@/lib/channels/reply-pause";
import { draftNudgeReply } from "@/lib/flow/llm";
import { leadRepliedSinceAnchor } from "@/lib/flow/helpers";
import { prisma } from "@/lib/db";
import { RAPID_DEMO_CLERK_ORG_PREFIX } from "@/lib/rapid-demo/guards";
import type { FlowDefinition } from "@/lib/flow/types";
import type { OwnerAlertEvent } from "@/lib/crm/alerts-send";
import type { ClientSourceSyncEvent } from "@/lib/client-sources/dispatch";

export const runAgentTurn = inngest.createFunction(
  {
    id: "run-agent-turn",
    retries: 3,
    concurrency: [{ key: "event.data.conversationId", limit: 1 }],
  },
  { event: "agent/turn.requested" },
  async ({ event, step }) => {
    const { tenantId, conversationId, resume, triggerMessageId, inboundAt } = event.data as {
      tenantId: string;
      conversationId: string;
      resume?: boolean;
      triggerMessageId?: string;
      inboundAt?: number;
    };

    // Single durable step - missing convo is skipped inside runTurnNow (no extra load-context).
    const result = await step.run("interpret", async () => {
      const interpretStarted = Date.now();
      const turn = await runTurnNow({
        tenantId,
        conversationId,
        resume,
        triggerMessageId,
        inboundAt,
      });
      console.log(
        JSON.stringify({
          msg: "inngest.turn",
          tenantId,
          conversationId,
          interpret_ms: Date.now() - interpretStarted,
          stage: turn.stage,
          action: turn.action,
          skipped: "skipped" in turn ? turn.skipped : undefined,
        }),
      );
      return turn;
    });

    if ("skipped" in result && result.skipped === "missing_conversation") {
      return { skipped: "missing_conversation" };
    }

    const nudgeEvent = (result as { nudgeEvent?: NudgeRequestedEvent | null }).nudgeEvent;
    if (nudgeEvent) {
      await step.sendEvent("schedule-nudge", nudgeEvent);
    }

    const ownerAlertEvents = (result as { ownerAlertEvents?: OwnerAlertEvent[] }).ownerAlertEvents ?? [];
    if (ownerAlertEvents.length) {
      await step.sendEvent("owner-alerts", ownerAlertEvents);
    }

    return {
      ...result,
      nudgeScheduled: Boolean(nudgeEvent),
    };
  },
);

export const nudgeIfSilent = inngest.createFunction(
  {
    id: "nudge-if-silent",
    concurrency: [{ key: "event.data.conversationId", limit: 1 }],
    // `event` = incoming turn.requested; `async` = this nudge.requested.
    // Any new turn for the conversation cancels the pending reminder; that
    // turn will schedule a fresh one if the stage still wants it.
    cancelOn: [
      {
        event: "agent/turn.requested",
        if: "event.data.conversationId == async.data.conversationId && event.data.tenantId == async.data.tenantId",
        timeout: "30d",
      },
    ],
  },
  { event: "agent/nudge.requested" },
  async ({ event, step }) => {
    const data = event.data as {
      tenantId: string;
      conversationId: string;
      expectedStage: string;
      nudgeAt: string;
      template: string;
      flowVersion?: number;
      scheduledAfterMessageId?: string;
      anchorLeadMessageAt?: string;
    };
    await step.sleepUntil("wait", new Date(data.nudgeAt));
    return step.run("maybe-send", async () => {
      const convo = await prisma.conversation.findFirst({
        where: { id: data.conversationId, tenantId: data.tenantId },
        include: { lead: true, channel: true, agent: true },
      });
      if (!convo) return { skipped: "missing" };
      if (convo.status !== "open") return { skipped: convo.status };
      const flow = convo.agent.flow as FlowDefinition;
      const expectedStage = flow.stages[data.expectedStage];
      if (!expectedStage || expectedStage.type === "terminal") {
        return { skipped: "terminal" };
      }
      const currentStage = flow.stages[convo.flowState];
      if (currentStage?.type === "terminal") return { skipped: "terminal" };
      if (convo.flowState !== data.expectedStage) return { skipped: "moved-on" };
      if (
        data.flowVersion != null &&
        convo.agent.flowVersion !== data.flowVersion
      ) {
        return { skipped: "stale-flow" };
      }
      const ctx = await loadTurnContext(data.tenantId, data.conversationId);
      if (!agentRepliesAllowed(ctx)) return { skipped: "agent_replies_disabled" };
      if (await isReplyPaused(data.tenantId, convo.lead.externalUserId)) {
        return { skipped: "reply_paused" };
      }
      if (await isMutedByCampaign(data.tenantId, convo.lead.externalUserId)) {
        return { skipped: "campaign_muted" };
      }
      const stage = flow.stages[data.expectedStage];
      if (!stage) return { skipped: "missing-stage" };
      if (
        data.anchorLeadMessageAt &&
        leadRepliedSinceAnchor(ctx.messages, data.anchorLeadMessageAt)
      ) {
        return { skipped: "replied" };
      }
      const text = await draftNudgeReply(ctx, stage, data.template);
      if (!text.trim()) return { skipped: "empty-nudge" };
      const anchor = data.scheduledAfterMessageId ?? "0";
      const nudgeKey = `nudge-out-${data.conversationId}-${data.expectedStage}-${anchor}`;
      await sendAndSave(ctx, text, { idempotencyKey: nudgeKey });
      return { sent: true };
    });
  },
);

/** Same minute as client-sources-hourly, so both share one Neon wake. */
export const crmDigest = inngest.createFunction(
  { id: "crm-digest", retries: 2 },
  { cron: "0 * * * *" },
  async ({ step }) => {
    const { digestFeatureOn } = await import("@/lib/crm/flags");
    if (!digestFeatureOn()) return { skipped: "flag_off" };
    const { localDateAndHour } = await import("@/lib/crm/digest");
    // Memoized so replays (retries, step re-execution) see the same instant
    // instead of drifting to whatever wall-clock time the replay happens at.
    const nowIso = await step.run("now", () => new Date().toISOString());
    const now = new Date(nowIso);
    const tenants = await step.run("tenants", () =>
      cronStep(() =>
        prisma.tenant.findMany({
          where: {
            digestEnabled: true,
            NOT: { clerkOrgId: { startsWith: RAPID_DEMO_CLERK_ORG_PREFIX } },
          },
          select: { id: true, timezone: true, digestHour: true },
        }),
      ),
    );
    const due = tenants.filter((t) => localDateAndHour(now, t.timezone).hour === t.digestHour);
    if (due.length === 0) return { tenants: 0 };
    // One Meta lookup per run, shared by every tenant due this hour.
    const approved = await step.run("approved-templates", async () => {
      const { loadApprovedDigestTemplates } = await import("@/lib/crm/digest-send");
      return loadApprovedDigestTemplates();
    });
    for (const t of due) {
      await step.run(`digest-${t.id}`, () =>
        cronStep(async () => {
          const { runDigestForTenant } = await import("@/lib/crm/digest-send");
          return runDigestForTenant(t.id, now, new Set(approved));
        }),
      );
    }
    return { tenants: due.length };
  },
);

/**
 * Instant WhatsApp alert to the owner for one approval or handoff task. In
 * off hours with "hold", it sleeps until they end; recipients are re-read
 * after the wait, so a task handled in the meantime sends nothing. One step
 * per recipient, so a retry never re-sends to whoever already got it.
 */
export const ownerAlert = inngest.createFunction(
  { id: "owner-alert", retries: 2 },
  { event: "crm/owner-alert.requested" },
  async ({ event, step }) => {
    const { tenantId, taskId } = event.data as OwnerAlertEvent["data"];
    const nowIso = await step.run("now", () => new Date().toISOString());
    const plan = await step.run("plan", async () => {
      const { planOwnerAlert } = await import("@/lib/crm/alerts-send");
      return planOwnerAlert(tenantId, taskId, new Date(nowIso));
    });
    if (!plan.send) return { skipped: plan.reason };
    if (new Date(plan.at).getTime() > new Date(nowIso).getTime()) {
      await step.sleepUntil("off-hours", plan.at);
    }
    const recipients = await step.run("recipients", async () => {
      const { ownerAlertRecipients } = await import("@/lib/crm/alerts-send");
      return ownerAlertRecipients(tenantId, taskId);
    });
    if (recipients.length === 0) return { recipients: 0, sent: {} };
    // One Meta lookup per alert, shared by every recipient.
    const approved = await step.run("approved-templates", async () => {
      const { loadApprovedDigestTemplates } = await import("@/lib/crm/digest-send");
      return loadApprovedDigestTemplates();
    });
    const sent: Record<string, string> = {};
    for (const recipientId of recipients) {
      sent[recipientId] = await step.run(`send-${recipientId}`, async () => {
        const { sendOwnerAlert } = await import("@/lib/crm/alerts-send");
        return sendOwnerAlert(tenantId, taskId, recipientId, new Date(), new Set(approved));
      });
    }
    return { recipients: recipients.length, sent };
  },
);

/**
 * Pull one tenant CRM into Contact rows. One durable step per page, so a retry
 * resumes at the failed page instead of starting over. One sync per source at
 * a time. Writes Contact rows only: no Lead, no digest item, no lead count.
 */
export const clientSourceSync = inngest.createFunction(
  {
    id: "client-source-sync",
    retries: 2,
    concurrency: [{ key: "event.data.sourceId", limit: 1 }],
  },
  { event: "client-sources/sync.requested" },
  async ({ event, step }) => {
    const data = (event.data ?? {}) as Partial<ClientSourceSyncEvent["data"]>;
    const tenantId = typeof data.tenantId === "string" ? data.tenantId.trim() : "";
    const sourceId = typeof data.sourceId === "string" ? data.sourceId.trim() : "";
    const mode = data.mode === "full" || data.mode === "incremental" ? data.mode : "incremental";
    // Inngest Dev "Functions → Invoke" sends `{}` unless you paste event.data — fail loud.
    if (!tenantId || !sourceId) {
      throw new Error(
        "client-sources/sync.requested requires event.data.tenantId and event.data.sourceId (use Events tab or Sync now, not bare Invoke)",
      );
    }
    const { updatedSince } = await step.run("begin", async () => {
      const { beginSourceSync } = await import("@/lib/client-sources/store");
      return beginSourceSync(tenantId, sourceId, mode);
    });
    const { addCounts, emptyCounts } = await import("@/lib/client-sources/sync");
    let counts = emptyCounts();
    let cursor: string | null = null;
    const MAX_PAGES = 2_000;
    let complete = false;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await step.run(`page-${i}`, async () => {
        const { syncSourcePage } = await import("@/lib/client-sources/store");
        return syncSourcePage(tenantId, sourceId, cursor, updatedSince);
      });
      counts = addCounts(counts, page.counts);
      cursor = page.nextCursor;
      if (!cursor) {
        complete = true;
        break;
      }
    }
    const stats = await step.run("finish", async () => {
      const { finishSourceSync } = await import("@/lib/client-sources/store");
      return finishSourceSync(tenantId, sourceId, counts, mode, complete);
    });
    // A resumed CSV upload may have added people in the attempt that failed, so a new version always counts.
    if (stats.created > 0 || stats.versionActivated) {
      const waiting = await step.run("waiting-campaigns", async () => {
        const { campaignsForNewClients } = await import("@/lib/campaigns/engine");
        return campaignsForNewClients(tenantId, sourceId);
      });
      if (waiting.length) {
        const { campaignRunEvent } = await import("@/lib/campaigns/run-event");
        const now = new Date();
        await step.sendEvent(
          "run-waiting-campaigns",
          waiting.map((c) => campaignRunEvent(tenantId, c.id, now)),
        );
      }
    }
    return stats;
  },
);

/**
 * Same minute as crm-digest, so both share one Neon wake. A full sync stays manual.
 * A CSV source changes only when someone uploads a file, so there is nothing to poll.
 */
export const clientSourcesHourly = inngest.createFunction(
  { id: "client-sources-hourly", retries: 1 },
  { cron: "0 * * * *" },
  async ({ step }) => {
    const sources = await step.run("sources", () =>
      cronStep(() => prisma.clientSource.findMany({ where: { kind: { not: "csv" } }, select: { id: true, tenantId: true } })),
    );
    if (!sources.length) return { sources: 0 };
    const { syncEvent } = await import("@/lib/client-sources/dispatch");
    await step.sendEvent(
      "sync-sources",
      sources.map((s) => syncEvent(s.tenantId, s.id, "incremental")),
    );
    return { sources: sources.length };
  },
);

const CAMPAIGN_WAKE_REASONS = new Set(["quiet_hours", "daily_ceiling", "waiting_follow_up", "not_due", "continue"]);

/** Sleep until the next useful pass, then start the run. Sleeping does not call Vercel or Neon. */
async function scheduleCampaignWake(
  step: GetStepTools<typeof inngest>,
  tenantId: string,
  campaignId: string,
  reason: string,
): Promise<string | null> {
  if (!CAMPAIGN_WAKE_REASONS.has(reason)) return null;
  const at = await step.run("next-wake", async () => {
    const { nextCampaignWake } = await import("@/lib/campaigns/engine");
    return nextCampaignWake(tenantId, campaignId, reason as CampaignWakeReason, new Date());
  });
  if (!at) return null;
  const { campaignWaitEvent } = await import("@/lib/campaigns/run-event");
  await step.sendEvent("schedule-wait", campaignWaitEvent(tenantId, campaignId, at));
  return at;
}

/**
 * Sleeps until a quiet-hours, ceiling, or follow-up wait is over, then queues the run.
 * It does not hold the tenant lock, so other campaigns for that tenant can still run.
 */
export const campaignWait = inngest.createFunction(
  { id: "campaign-wait", retries: 1 },
  { event: "campaigns/wait.requested" },
  async ({ event, step }) => {
    const { tenantId, campaignId, at } = event.data as { tenantId: string; campaignId: string; at: string };
    if (!at || Number.isNaN(Date.parse(at))) return { skipped: "bad-at" };
    await step.sleepUntil("until-next", new Date(at));
    const { campaignRunEvent } = await import("@/lib/campaigns/run-event");
    await step.sendEvent("run", campaignRunEvent(tenantId, campaignId, new Date()));
    return { at };
  },
);

/**
 * One campaign run. One run per tenant at a time, so the daily ceiling for the
 * tenant's number is counted against settled numbers. Each chunk is a durable
 * step; inside it every row is claimed (queued → sending) before the send, so
 * a retried chunk skips rows it already sent.
 */
export const campaignRun = inngest.createFunction(
  {
    id: "campaign-run",
    retries: 2,
    concurrency: [{ key: "event.data.tenantId", limit: 1 }],
  },
  { event: "campaigns/run.requested" },
  async ({ event, step }) => {
    const { tenantId, campaignId } = event.data as { tenantId: string; campaignId: string };
    const prep = await step.run("prepare", async () => {
      const { prepareCampaignRun } = await import("@/lib/campaigns/engine");
      return prepareCampaignRun(tenantId, campaignId);
    });
    if (!prep.go) {
      const wakeAt = await scheduleCampaignWake(step, tenantId, campaignId, prep.reason);
      return { skipped: prep.reason, wakeAt };
    }
    const started = await step.run("started", () => Date.now());
    const { CHUNK_SIZE, runStepCeiling, summarizeRunTiming } = await import("@/lib/campaigns/rules");
    const steps = runStepCeiling(prep.budget);
    let left = prep.budget;
    let sent = 0;
    const timings: { elapsedMs: number; processMs: number; rows: number }[] = [];
    for (let i = 0; left > 0 && i < steps; i++) {
      const chunk = await step.run(`chunk-${i}`, async () => {
        const { sendCampaignChunk } = await import("@/lib/campaigns/engine");
        return sendCampaignChunk(tenantId, campaignId, Math.min(CHUNK_SIZE, left));
      });
      sent += chunk.sent;
      timings.push({ elapsedMs: chunk.elapsedMs, processMs: chunk.processMs, rows: chunk.rows });
      left -= chunk.attempted + chunk.skipped;
      if ((chunk.queuedLeft === 0 && chunk.followUpsLeft === 0) || chunk.attempted + chunk.skipped === 0) break;
    }
    const status = await step.run("finish", async () => {
      const { finishCampaignRun } = await import("@/lib/campaigns/engine");
      return finishCampaignRun(tenantId, campaignId);
    });
    await step.run("record-duration", async () => {
      const { prisma } = await import("@/lib/db");
      await prisma.campaign.updateMany({
        where: { id: campaignId, tenantId },
        data: summarizeRunTiming(Date.now() - started, timings),
      });
    });
    const wakeReason = status === "scheduled" ? "waiting_follow_up" : status === "sending" ? "continue" : "";
    const wakeAt = wakeReason ? await scheduleCampaignWake(step, tenantId, campaignId, wakeReason) : null;
    return { sent, status, wakeAt };
  },
);

/**
 * Sorts a campaign reply into the campaign's labels. Waits for two quiet minutes (15 at
 * most) so messages sent one after another are read together. One run per recipient.
 */
export const classifyCampaignReplies = inngest.createFunction(
  {
    id: "campaign-reply-classify",
    retries: 4,
    debounce: { key: "event.data.sendId", period: "2m", timeout: "15m" },
    concurrency: [{ key: "event.data.sendId", limit: 1 }],
  },
  { event: "campaigns/reply.received" },
  ({ event, step }) => classifyStep(step, event.data as { tenantId: string; sendId: string }),
);

/** The same, when the owner asks for it. No wait. */
export const reclassifyCampaignReplies = inngest.createFunction(
  { id: "campaign-reply-reclassify", retries: 4, concurrency: [{ key: "event.data.sendId", limit: 1 }, { limit: 5 }] },
  { event: "campaigns/reply.reclassify" },
  ({ event, step }) => classifyStep(step, event.data as { tenantId: string; sendId: string }),
);

function classifyStep(step: GetStepTools<typeof inngest>, data: { tenantId: string; sendId: string }) {
  return step.run("classify", async () => {
    const { classifyCampaignReply } = await import("@/lib/campaigns/classify");
    return classifyCampaignReply(data.tenantId, data.sendId);
  });
}

/** Drop expired demo tenants and wipe page text still inside the rate-limit window. */
// export const purgeRapidDemos = inngest.createFunction(
//   { id: "purge-rapid-demos", retries: 1 },
//   { cron: "15 3 * * *" },
//   async ({ step }) =>
//     step.run("purge", async () => {
//       const { purgeExpiredRapidDemos } = await import("@/lib/rapid-demo/cleanup");
//       return purgeExpiredRapidDemos();
//     }),
// );

/** Crons register on production. A second environment opts in only with INNGEST_CRONS=1. */
function cronsEnabled(): boolean {
  return process.env.VERCEL_ENV === "production" || process.env.INNGEST_CRONS === "1";
}

const cronFunctions = cronsEnabled() ? [crmDigest, clientSourcesHourly] : [];

export const inngestFunctions = [runAgentTurn, nudgeIfSilent, ownerAlert, clientSourceSync, campaignRun, campaignWait, classifyCampaignReplies, reclassifyCampaignReplies, ...cronFunctions
    // , purgeRapidDemos
];
