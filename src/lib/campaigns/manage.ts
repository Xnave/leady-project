import { Prisma } from "@prisma/client";
import { z } from "zod";
import { messageFields } from "@/lib/client-sources/message-fields";
import { normalizeClientPhone } from "@/lib/client-sources/phone";
import { prisma } from "@/lib/db";
import { uiCopy, type UiLang } from "@/lib/ui";
import { freezeAudience, fillAudienceMessage, pageAudience, parseAudience, parseParamSpecs, previewCampaign, type Preview } from "./engine";
import {
  audienceSchema,
  DECLARATION_VERSION,
  CAMPAIGN_SEND_GAP_DEFAULT_MS,
  CAMPAIGN_SEND_GAP_MAX_MS,
  CAMPAIGN_SEND_GAP_MIN_MS,
  escalateStepOf,
  followUpStepSchema,
  GOALS,
  MAX_REMINDERS,
  nextStatus,
  paramSchema,
  parseFollowUps,
  sendSteps,
  sendWindowSchema,
  type CampaignAction,
} from "./rules";
import { loadCampaignSettings } from "./store";
import { termsAccepted } from "./settings";
import { replyOutcomesSchema } from "./outcomes";
import { countRecipients } from "./progress";
import { isSendable, templateVariables } from "./templates";

/**
 * Campaign lifecycle for owners: draft → confirm (with the declaration) →
 * scheduled → sending → done, plus pause / resume / cancel. Every query is
 * scoped by tenantId.
 */

export type Actor = { actorUserId: string; actorLabel: string };

export const campaignInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  templateId: z.string().min(1),
  audience: audienceSchema,
  params: z.array(paramSchema).max(20).default([]),
  goal: z.enum(GOALS).default("handoff"),
  brief: z.string().trim().max(2000).default(""),
  batchSize: z.number().int().min(1).max(100_000).nullable().default(null),
  /** ISO time; null = as soon as it is confirmed. */
  scheduledAt: z.string().datetime({ offset: true }).nullable().default(null),
  /** Null keeps the Israeli default. */
  sendWindow: sendWindowSchema.nullable().default(null),
  /** Empty keeps a single send. Otherwise up to two reminders, then an optional advisor task. */
  followUps: z
    .array(followUpStepSchema)
    .refine((steps) => steps.filter((s) => s.onSilence === "send").length <= MAX_REMINDERS)
    .refine((steps) => steps.filter((s) => s.onSilence === "escalate").length <= 1)
    .default([]),
  /** Off keeps the agent silent for people whose last campaign message is from this campaign. */
  agentReplies: z.boolean().default(true),
  /** Labels for replies. Empty means replies are not classified. */
  replyOutcomes: replyOutcomesSchema.default([]),
  /** Milliseconds between recipients. Defaults to 30 seconds. */
  sendGapMs: z.number().int().min(CAMPAIGN_SEND_GAP_MIN_MS).max(CAMPAIGN_SEND_GAP_MAX_MS).default(CAMPAIGN_SEND_GAP_DEFAULT_MS),
});
export type CampaignInput = z.infer<typeof campaignInputSchema>;

export const confirmBodySchema = z.object({
  declarationAccepted: z.literal(true),
  declarationVersion: z.literal(DECLARATION_VERSION),
  language: z.enum(["he", "en"]),
});

export const actionBodySchema = z.object({
  action: z.enum(["pause", "resume", "cancel"]),
});

export type CampaignError =
  | "not_enabled"
  | "terms_required"
  | "invalid"
  | "template_not_found"
  | "template_not_approved"
  | "params_mismatch"
  | "unknown_field"
  | "not_found"
  | "not_draft"
  | "declaration_required"
  | "no_recipients"
  | "audience_too_large"
  | "bad_transition";

async function gate(tenantId: string): Promise<CampaignError | null> {
  const settings = await loadCampaignSettings(tenantId);
  if (!settings.enabled) return "not_enabled";
  if (!termsAccepted(settings)) return "terms_required";
  return null;
}

/** Params must cover {{1}}..{{n}} of the chosen template exactly. */
export function expectedParamCount(body: string): number {
  const vars = templateVariables(body);
  return vars.length ? Math.max(...vars) : 0;
}

async function checkTemplate(tenantId: string, input: CampaignInput): Promise<CampaignError | null> {
  const template = await prisma.whatsAppTemplate.findFirst({ where: { id: input.templateId, tenantId } });
  if (!template) return "template_not_found";
  if (!isSendable(template.status)) return "template_not_approved";
  if (input.params.length !== expectedParamCount(template.body)) return "params_mismatch";
  for (const step of parseFollowUps(input.followUps)) {
    if (!step.templateId) continue;
    const follow = await prisma.whatsAppTemplate.findFirst({ where: { id: step.templateId, tenantId } });
    if (!follow) return "template_not_found";
    if (!isSendable(follow.status)) return "template_not_approved";
    if ((step.params ?? input.params).length !== expectedParamCount(follow.body)) return "params_mismatch";
  }
  return null;
}

/** A field the audience's sources do not have would skip everyone, unless there is text to use instead. */
async function checkFields(tenantId: string, input: CampaignInput): Promise<CampaignError | null> {
  const specs = [...input.params, ...parseFollowUps(input.followUps).flatMap((s) => s.params ?? [])];
  const needed = specs.filter((s) => s.source === "mapped" && !s.fallback.trim()).map((s) => s.key);
  if (!needed.length) return null;
  if (input.audience.kind !== "clients") return "unknown_field";
  const { sourceId } = input.audience;
  const sources = await prisma.clientSource.findMany({
    where: { tenantId, ...(sourceId && sourceId !== "all" ? { id: sourceId } : {}) },
    select: { kind: true, config: true },
  });
  const known = new Set(sources.flatMap((s) => messageFields(s).map((f) => f.key)));
  return needed.every((key) => known.has(key)) ? null : "unknown_field";
}

/** A specific source must belong to this tenant. "all" and a frozen audience do not name one. */
async function checkAudience(tenantId: string, input: CampaignInput): Promise<CampaignError | null> {
  if (input.audience.kind !== "clients") return null;
  const sourceId = input.audience.sourceId;
  if (!sourceId || sourceId === "all") return null;
  const found = await prisma.clientSource.count({ where: { id: sourceId, tenantId } });
  if (!found) return "invalid";
  return null;
}

function data(input: CampaignInput) {
  return {
    name: input.name,
    templateId: input.templateId,
    audience: input.audience,
    params: input.params,
    goal: input.goal,
    brief: input.brief,
    batchSize: input.batchSize,
    scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
    sendWindow: input.sendWindow ?? Prisma.DbNull,
    sendGapMs: input.sendGapMs,
    followUps: parseFollowUps(input.followUps),
    agentReplies: input.agentReplies,
    replyOutcomes: input.replyOutcomes,
  };
}

/** Audience changed after a freeze → owner must confirm again. Template/params recompute at send. */
function audienceChanged(current: { audience: unknown }, input: CampaignInput): boolean {
  const audience = audienceSchema.safeParse(current.audience);
  if (!audience.success) return true;
  return JSON.stringify(audience.data) !== JSON.stringify(input.audience);
}

export async function createCampaign(
  tenantId: string,
  actor: Actor,
  raw: unknown,
): Promise<{ id: string } | { error: CampaignError; detail?: string }> {
  const denied = await gate(tenantId);
  if (denied) return { error: denied };
  const parsed = campaignInputSchema.safeParse(raw);
  if (!parsed.success) return { error: "invalid", detail: parsed.error.issues.map((i) => i.path.join(".")).join(", ") };
  const bad = await checkTemplate(tenantId, parsed.data);
  if (bad) return { error: bad };
  const badAudience = await checkAudience(tenantId, parsed.data);
  if (badAudience) return { error: badAudience };
  const badField = await checkFields(tenantId, parsed.data);
  if (badField) return { error: badField };
  const row = await prisma.campaign.create({ data: { tenantId, createdBy: actor.actorLabel, ...data(parsed.data) } });
  return { id: row.id };
}

export async function updateCampaign(
  tenantId: string,
  id: string,
  raw: unknown,
): Promise<{ ok: true; needsReconfirm?: true; wake?: true } | { error: CampaignError; detail?: string }> {
  const denied = await gate(tenantId);
  if (denied) return { error: denied };
  const current = await prisma.campaign.findFirst({
    where: { id, tenantId },
    select: { status: true, audience: true, materializedAt: true, followUps: true },
  });
  if (!current) return { error: "not_found" };
  if (!["draft", "paused", "scheduled", "sending"].includes(current.status)) return { error: "not_draft" };
  const parsed = campaignInputSchema.safeParse(raw);
  if (!parsed.success) return { error: "invalid", detail: parsed.error.issues.map((i) => i.path.join(".")).join(", ") };
  const bad = await checkTemplate(tenantId, parsed.data);
  if (bad) return { error: bad };
  const badAudience = await checkAudience(tenantId, parsed.data);
  if (badAudience) return { error: badAudience };
  const badField = await checkFields(tenantId, parsed.data);
  if (badField) return { error: badField };

  const invalidate = Boolean(current.materializedAt) && audienceChanged(current, parsed.data);
  if (!invalidate) {
    const res = await prisma.campaign.updateMany({ where: { id, tenantId, status: current.status }, data: data(parsed.data) });
    if (res.count === 0) return { error: "not_draft" };
    // A waiting campaign sleeps until the old delay, so a new one needs a run to plan the next wake.
    const before = JSON.stringify(parseFollowUps(current.followUps));
    const replan = current.status === "scheduled" && current.materializedAt && before !== JSON.stringify(parseFollowUps(parsed.data.followUps));
    return replan ? { ok: true, wake: true } : { ok: true };
  }

  const cleared = await prisma.$transaction(async (tx) => {
    const res = await tx.campaign.updateMany({
      where: { id, tenantId, status: current.status },
      data: {
        ...data(parsed.data),
        status: "draft",
        materializedAt: null,
        confirmedAt: null,
        confirmedBy: "",
        waitReason: "",
      },
    });
    if (res.count === 0) return false;
    await tx.campaignSend.deleteMany({
      where: { campaignId: id, tenantId, status: { in: ["queued", "skipped"] } },
    });
    return true;
  });
  if (!cleared) return { error: "not_draft" };
  return { ok: true, needsReconfirm: true };
}

export async function previewFor(tenantId: string, id: string): Promise<Preview | { error: CampaignError | "bad_audience" }> {
  const campaign = await prisma.campaign.findFirst({ where: { id, tenantId }, include: { template: { select: { category: true } } } });
  if (!campaign) return { error: "not_found" };
  return previewCampaign(campaign);
}

const templateText = { select: { category: true, text: true, body: true } } as const;

export async function audiencePage(
  tenantId: string,
  id: string,
  opts: { cursor?: string; reason?: "not_allowlisted" | null },
) {
  const campaign = await prisma.campaign.findFirst({ where: { id, tenantId }, include: { template: templateText } });
  if (!campaign) return { error: "not_found" as const };
  return pageAudience(campaign, opts);
}

export type CampaignMessage = { title: string; text: string; delayMs: number };

/** The opener and each reminder, filled for one person. Variables stay as they are when there is nobody, or a value is missing. */
export async function campaignMessages(
  campaign: Parameters<typeof fillAudienceMessage>[0] & { followUps: unknown; template: { title: string; text: string } },
  who: { contactId: string | null; leadId: string | null } | null,
): Promise<{ opener: CampaignMessage; reminders: CampaignMessage[]; taskAfterMs: number | null }> {
  const steps = parseFollowUps(campaign.followUps);
  const reminders = sendSteps(steps);
  const templates = reminders.length
    ? await prisma.whatsAppTemplate.findMany({
        where: { tenantId: campaign.tenantId, id: { in: reminders.flatMap((r) => r.templateId ?? []) } },
        select: { id: true, title: true, text: true, category: true },
      })
    : [];
  const fill = async (template: { title: string; text: string; category: string }, params: unknown, delayMs: number): Promise<CampaignMessage> => {
    const filled = who ? await fillAudienceMessage({ ...campaign, template }, who, new Date(), params) : null;
    return { title: template.title, text: filled && "text" in filled ? filled.text : template.text, delayMs };
  };
  return {
    opener: await fill(campaign.template, campaign.params, 0),
    reminders: await Promise.all(
      reminders.map((r) => fill(templates.find((t) => t.id === r.templateId) ?? { title: "", text: "", category: "" }, r.params ?? campaign.params, r.delayMs)),
    ),
    taskAfterMs: escalateStepOf(steps)?.delayMs ?? null,
  };
}

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

async function resolveAudiencePhone(
  tenantId: string,
  who: { contactId?: string | null; leadId?: string | null },
): Promise<{ phone: string } | { error: "not_found" | "no_phone" }> {
  if (who.contactId) {
    const row = await prisma.contact.findFirst({
      where: { id: who.contactId, tenantId },
      select: { phone: true, phoneStatus: true },
    });
    if (!row) return { error: "not_found" };
    if (row.phoneStatus !== "ok") return { error: "no_phone" };
    const phone = digits(row.phone);
    return phone.length >= 10 ? { phone } : { error: "no_phone" };
  }
  if (who.leadId) {
    const row = await prisma.lead.findFirst({
      where: { id: who.leadId, tenantId },
      select: { externalUserId: true, fields: true, channel: { select: { provider: true } } },
    });
    if (!row) return { error: "not_found" };
    const fromWhatsApp = row.channel.provider === "whatsapp" ? digits(row.externalUserId) : "";
    if (fromWhatsApp.length >= 10) return { phone: fromWhatsApp };
    const raw = (row.fields as { phone?: unknown } | null)?.phone;
    const normalized = normalizeClientPhone(raw, "972");
    if (normalized.status !== "ok") return { error: "no_phone" };
    return { phone: normalized.phone };
  }
  return { error: "not_found" };
}

/** Remember one audience phone on the tenant test list. The caller sends an id, not the number. */
export async function allowAudiencePhone(
  tenantId: string,
  who: { contactId?: string | null; leadId?: string | null; sendId?: string | null },
): Promise<{ ok: true; requeued?: boolean } | { error: "not_found" | "no_phone" }> {
  const sendId = typeof who.sendId === "string" ? who.sendId : "";
  let phone = "";

  if (sendId) {
    const send = await prisma.campaignSend.findFirst({
      where: { id: sendId, tenantId },
      select: { phone: true, contactId: true, leadId: true },
    });
    if (!send) return { error: "not_found" };
    if (!send.phone.startsWith("none:") && digits(send.phone).length >= 10) phone = digits(send.phone);
    else {
      const resolved = await resolveAudiencePhone(tenantId, { contactId: send.contactId, leadId: send.leadId });
      if ("error" in resolved) return resolved;
      phone = resolved.phone;
    }
  } else {
    const resolved = await resolveAudiencePhone(tenantId, who);
    if ("error" in resolved) return resolved;
    phone = resolved.phone;
  }

  await prisma.campaignAllowPhone.upsert({
    where: { tenantId_phone: { tenantId, phone } },
    create: { tenantId, phone },
    update: {},
  });

  const flipped = await prisma.campaignSend.updateMany({
    where: sendId
      ? { id: sendId, tenantId, status: "skipped", skipReason: "not_allowlisted" }
      : { tenantId, phone, status: "skipped", skipReason: "not_allowlisted" },
    data: { status: "queued", skipReason: "", error: "" },
  });
  return { ok: true, requeued: flipped.count > 0 };
}

export function declarationText(lang: UiLang): string {
  return uiCopy(lang).campaigns.run.declaration;
}

/**
 * The owner confirms: the declaration is stored with its text and version in
 * the same transaction that schedules the campaign. No declaration, no send.
 */
export async function confirmCampaign(
  tenantId: string,
  id: string,
  actor: Actor,
  body: { declarationAccepted?: unknown; declarationVersion?: unknown; language?: unknown },
  now = new Date(),
): Promise<{ ok: true; scheduledAt: string; recipients: number } | { error: CampaignError }> {
  const denied = await gate(tenantId);
  if (denied) return { error: denied };
  if (body.declarationAccepted !== true || body.declarationVersion !== DECLARATION_VERSION) return { error: "declaration_required" };
  const lang: UiLang = body.language === "en" ? "en" : "he";
  const campaign = await prisma.campaign.findFirst({ where: { id, tenantId }, include: { template: true, tenant: { select: { name: true } } } });
  if (!campaign) return { error: "not_found" };
  if (campaign.status !== "draft") return { error: "not_draft" };
  if (!isSendable(campaign.template.status)) return { error: "template_not_approved" };
  if (!parseAudience(campaign.audience)) return { error: "invalid" };
  if (parseParamSpecs(campaign.params).length !== expectedParamCount(campaign.template.body)) return { error: "params_mismatch" };
  const preview = await previewCampaign(campaign, now);
  if ("error" in preview) return { error: preview.error === "audience_too_large" ? "audience_too_large" : "invalid" };
  if (preview.eligible === 0) return { error: "no_recipients" };

  const scheduledAt = campaign.scheduledAt && campaign.scheduledAt > now ? campaign.scheduledAt : now;
  const confirmed = await prisma.$transaction(
    async (tx): Promise<CampaignError | null> => {
      const frozen = await freezeAudience(tx, campaign, now);
      if (frozen === "audience_too_large") return "audience_too_large";
      if (frozen) return "invalid";
      const updated = await tx.campaign.updateMany({
        where: { id, tenantId, status: "draft" },
        data: { status: "scheduled", scheduledAt, confirmedAt: now, confirmedBy: actor.actorLabel, materializedAt: now, waitReason: "" },
      });
      if (updated.count === 0) return "not_draft";
      const declaration = {
        actorUserId: actor.actorUserId,
        actorLabel: actor.actorLabel,
        textVersion: DECLARATION_VERSION,
        text: declarationText(lang),
        language: lang,
        recipientCount: preview.eligible,
      };
      await tx.ownerDeclaration.upsert({
        where: { campaignId: id },
        create: { tenantId, campaignId: id, ...declaration },
        update: declaration,
      });
      return null;
    },
    { timeout: 20_000 },
  );
  if (confirmed) return { error: confirmed };
  console.log(JSON.stringify({ msg: "campaigns.confirmed", tenantId, campaignId: id, actor: actor.actorLabel, recipients: preview.eligible }));
  return { ok: true, scheduledAt: scheduledAt.toISOString(), recipients: preview.eligible };
}

export async function actOnCampaign(
  tenantId: string,
  id: string,
  action: CampaignAction,
): Promise<{ status: string; scheduledAt: string | null } | { error: CampaignError }> {
  const campaign = await prisma.campaign.findFirst({ where: { id, tenantId } });
  if (!campaign) return { error: "not_found" };
  const next = nextStatus(campaign.status, action);
  if (!next) return { error: "bad_transition" };
  if (action === "resume") {
    const denied = await gate(tenantId);
    if (denied) return { error: denied };
  }
  const extra: Record<string, unknown> = {};
  if (action === "pause") extra.pauseReason = "owner";
  if (action === "resume") {
    extra.pauseReason = "";
    // The next run samples the sent count. Sampling here would miss a row the previous run already claimed.
    extra.resetBatch = true;
  }
  const res = await prisma.campaign.updateMany({ where: { id, tenantId, status: campaign.status }, data: { status: next, ...extra } });
  if (res.count === 0) return { error: "bad_transition" };
  if (action === "cancel") {
    await prisma.campaignSend.updateMany({ where: { campaignId: id, tenantId, status: "queued" }, data: { status: "skipped", skipReason: "canceled" } });
  }
  return { status: next, scheduledAt: campaign.scheduledAt?.toISOString() ?? null };
}

export type CampaignMetrics = { queued: number; sending: number; sent: number; failed: number; skipped: number; unknown: number };

function emptyMetrics(): CampaignMetrics {
  return { queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0, unknown: 0 };
}

/** Campaigns that take new people from this source, newest first. */
export async function campaignsUsingSource(tenantId: string, sourceId: string) {
  const rows = await prisma.campaign.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, name: true, status: true, audience: true },
  });
  return rows.flatMap(({ audience: raw, ...campaign }) => {
    const audience = parseAudience(raw);
    const uses = audience?.kind === "clients" && (audience.sourceId === "all" || audience.sourceId === sourceId);
    return uses ? [campaign] : [];
  });
}

export async function listCampaigns(tenantId: string) {
  const [rows, counts] = await Promise.all([
    prisma.campaign.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      include: { template: { select: { title: true } } },
      take: 200,
    }),
    prisma.campaignSend.groupBy({ by: ["campaignId", "status"], where: { tenantId }, _count: { _all: true } }),
  ]);
  const metrics = new Map<string, CampaignMetrics>();
  for (const c of counts) {
    const m = metrics.get(c.campaignId) ?? emptyMetrics();
    if (c.status in m) m[c.status as keyof CampaignMetrics] = c._count._all;
    metrics.set(c.campaignId, m);
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    pauseReason: r.pauseReason,
    waitReason: r.waitReason,
    templateTitle: r.template.title,
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    sendWindow: r.sendWindow,
    createdAt: r.createdAt.toISOString(),
    metrics: metrics.get(r.id) ?? emptyMetrics(),
  }));
}
export type CampaignListRow = Awaited<ReturnType<typeof listCampaigns>>[number];

export async function campaignDetail(tenantId: string, id: string) {
  const campaign = await prisma.campaign.findFirst({
    where: { id, tenantId },
    include: { template: true, declaration: true },
  });
  if (!campaign) return null;
  const groups = (answered: boolean) =>
    prisma.campaignSend.groupBy({
      by: ["status", "remindersSent", "outcome"],
      where: { campaignId: id, tenantId, repliedAt: answered ? { not: null } : null },
      _count: { _all: true },
    });
  const [byStatus, byReason, silent, answered, recent] = await Promise.all([
    prisma.campaignSend.groupBy({ by: ["status"], where: { campaignId: id, tenantId }, _count: { _all: true } }),
    prisma.campaignSend.groupBy({ by: ["skipReason"], where: { campaignId: id, tenantId, status: "skipped" }, _count: { _all: true } }),
    groups(false),
    groups(true),
    prisma.campaignSend.findMany({
      where: { campaignId: id, tenantId },
      orderBy: [{ sentAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
      take: 5000,
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
        skipReason: true,
        error: true,
        sentAt: true,
        leadId: true,
        contactId: true,
        remindersSent: true,
        repliedAt: true,
        lastReplyAt: true,
        outcome: true,
        outcomeLabel: true,
        outcomeReason: true,
        outcomeSource: true,
        outcomeAt: true,
        suggestedStepText: true,
        suggestedStepAt: true,
      },
    }),
  ]);
  const metrics = emptyMetrics();
  for (const s of byStatus) if (s.status in metrics) metrics[s.status as keyof CampaignMetrics] = s._count._all;
  return {
    campaign,
    metrics,
    counts: countRecipients([
      ...silent.map((g) => ({ ...g, answered: false, count: g._count._all })),
      ...answered.map((g) => ({ ...g, answered: true, count: g._count._all })),
    ]),
    skipReasons: Object.fromEntries(byReason.map((r) => [r.skipReason, r._count._all])) as Record<string, number>,
    recent,
  };
}
