import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizeClientPhone } from "@/lib/client-sources/phone";
import { messageReader } from "@/lib/client-sources/message-fields";
import { getConnector } from "@/lib/client-sources/registry";
import { isProductionRuntime } from "@/lib/dev-auth-bypass";
import { leadDisplayName } from "@/lib/leads";
import { listWhatsAppTemplates, sendWhatsAppTemplate, zernioConfigured } from "@/lib/zernio";
import { previewText } from "./templates";
import {
  allowList,
  mergeAllowList,
  audienceSchema,
  followsSource,
  startedAtRange,
  estimateCostUsd,
  CAMPAIGN_SEND_GAP_DEFAULT_MS,
  CAMPAIGN_SEND_GAP_MAX_MS,
  CAMPAIGN_SEND_GAP_MIN_MS,
  campaignSendWindow,
  DUE_CAMPAIGNS_PER_TICK,
  earliestSilenceAt,
  escalateStepOf,
  FREQUENCY_CAP_DAYS,
  includeInCampaignTick,
  inSendWindow,
  nextCampaignPass,
  isArchivedValue,
  OPEN_CONVERSATION_DAYS,
  paramSchema,
  resolveParams,
  sendBudget,
  sendSteps,
  STUCK_SENDING_MS,
  parseFollowUps,
  skipReasonFor,
  startOfZonedDay,
  type Audience,
  type FollowUpStep,
  type ParamSpec,
  type RecipientState,
  type SkipReason,
} from "./rules";
import { termsAccepted, settingsFromRow } from "./settings";
import { tenantWhatsAppAccount } from "./store";
import { isSendable, normalizeTemplateStatus } from "./templates";

/**
 * Campaign audience resolution and the send worker. Every query is scoped by
 * tenantId. Sending is one claimed row at a time (queued → sending → sent), so
 * a retried step does not send a row it already marked sent. A claim that never
 * recorded a result becomes `unknown` after STUCK_SENDING_MS and is not sent again.
 */

const DAY_MS = 24 * 3600 * 1000;
const AUDIENCE_CAP = 20_000;

export type Recipient = {
  phone: string;
  phoneStatus: "ok" | "missing" | "invalid";
  name: string;
  contactId: string | null;
  leadId: string | null;
  archived: boolean;
  /** Values a message can use, when this recipient is a contact. Leads have none. */
  mapped?: unknown;
};

export function parseAudience(raw: unknown): Audience | null {
  const parsed = audienceSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseParamSpecs(raw: unknown): ParamSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p) => paramSchema.safeParse(p)).flatMap((p) => (p.success ? [p.data] : []));
}

function digits(v: string): string {
  return v.replace(/\D/g, "");
}

/** WhatsApp id when it is a usable number. Otherwise the lead's phone field, as an Israeli number. */
function leadRecipientPhone(lead: { externalUserId: string; fields: unknown; channel: { provider: string } }): {
  phone: string;
  phoneStatus: Recipient["phoneStatus"];
} {
  const fromWhatsApp = lead.channel.provider === "whatsapp" ? digits(lead.externalUserId) : "";
  if (fromWhatsApp.length >= 10) return { phone: fromWhatsApp, phoneStatus: "ok" };
  const fields = (lead.fields ?? {}) as Record<string, unknown>;
  const raw = fields.phone;
  if (raw == null || (typeof raw === "string" && !raw.trim())) return { phone: "", phoneStatus: "missing" };
  const normalized = normalizeClientPhone(raw, "972");
  if (normalized.status === "ok") return { phone: normalized.phone, phoneStatus: "ok" };
  return { phone: "", phoneStatus: normalized.status === "invalid" ? "invalid" : "missing" };
}

/** Phones and people already stored on this campaign. They do not count toward the cap. */
async function alreadyOnCampaign(tenantId: string, campaignId?: string): Promise<{ contactIds: string[]; leadIds: string[]; phones: string[] }> {
  if (!campaignId) return { contactIds: [], leadIds: [], phones: [] };
  const rows = await prisma.campaignSend.findMany({
    where: { tenantId, campaignId },
    select: { contactId: true, leadId: true, phone: true },
  });
  return {
    contactIds: rows.flatMap((r) => (r.contactId ? [r.contactId] : [])),
    leadIds: rows.flatMap((r) => (r.leadId ? [r.leadId] : [])),
    phones: rows.map((r) => r.phone).filter((p) => p && !p.startsWith("none:")),
  };
}

/** Recipient fields for these contacts, in the order given. */
async function contactDetails(tenantId: string, ids: string[]) {
  const load = (batch: string[]) =>
    prisma.contact.findMany({
      where: { tenantId, id: { in: batch } },
      select: { id: true, phone: true, phoneStatus: true, name: true, leadId: true, sourceId: true, mapped: true, source: { select: { kind: true } } },
    });
  const byId = new Map<string, Awaited<ReturnType<typeof load>>[number]>();
  for (let i = 0; i < ids.length; i += 5_000) {
    for (const c of await load(ids.slice(i, i + 5_000))) byId.set(c.id, c);
  }
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Audience → one recipient per phone. Recipients with no usable phone are kept (keyed by id) so they are counted. */
export async function resolveAudience(
  tenantId: string,
  audience: Audience,
  now: Date,
  campaignId?: string,
  overflow: "refuse" | "take" = "refuse",
): Promise<Recipient[] | "audience_too_large"> {
  const taken = await alreadyOnCampaign(tenantId, campaignId);
  const out: Recipient[] = [];
  if (audience.kind === "clients") {
    const range = startedAtRange(audience, now);
    const hasRange = range.gte != null || range.lte != null;
    const dated = {
      startedAt: { not: null, ...(range.gte ? { gte: range.gte } : {}), ...(range.lte ? { lte: range.lte } : {}) },
      ...(audience.confidence.length ? { startedAtConfidence: { in: audience.confidence } } : {}),
    };
    const source = audience.sourceId && audience.sourceId !== "all" ? { sourceId: audience.sourceId } : {};
    // A stored client that now matches a skip rule (e.g. archived) is never an audience member,
    // and neither is one the owner removed from the source.
    const where =
      audience.includeNoStartedAt && !hasRange
        ? { tenantId, skipped: false, removedAt: null, ...source, OR: [dated, { startedAt: null }] }
        : { tenantId, skipped: false, removedAt: null, ...source, ...dated };
    // People already on the campaign are removed here, not in the query: a large campaign
    // would pass more ids than one Postgres statement accepts.
    const takenIds = new Set(taken.contactIds);
    const takenPhones = new Set(taken.phones);
    const matching = await prisma.contact.findMany({
      where,
      select: { id: true, phone: true },
      // Dated records first, so the one-per-phone merge keeps the client with a deal date.
      orderBy: { startedAt: { sort: "desc", nulls: "last" } },
    });
    const fresh = matching.filter((c) => !takenIds.has(c.id) && !takenPhones.has(c.phone));
    // Over the cap, confirm refuses. A later refresh keeps the first page.
    if (fresh.length > AUDIENCE_CAP && overflow === "refuse") return "audience_too_large";
    const contacts = await contactDetails(tenantId, fresh.slice(0, AUDIENCE_CAP).map((c) => c.id));
    const read = await messageReader(tenantId);
    for (const c of contacts) {
      const field = getConnector(c.source.kind)?.archivedField;
      const mapped = (c.mapped ?? {}) as Record<string, unknown>;
      out.push({
        phone: c.phone,
        phoneStatus: (c.phoneStatus as Recipient["phoneStatus"]) || "missing",
        name: c.name,
        contactId: c.id,
        leadId: c.leadId,
        archived: field ? isArchivedValue(mapped[field]) : false,
        mapped: read(c.sourceId, mapped),
      });
    }
  } else {
    const leadIds = audience.leadIds.filter((id) => !taken.leadIds.includes(id));
    const leads = await prisma.lead.findMany({
      where: { tenantId, id: { in: leadIds } },
      select: { id: true, externalUserId: true, displayName: true, fields: true, channel: { select: { provider: true } } },
    });
    for (const l of leads) {
      const { phone, phoneStatus } = leadRecipientPhone(l);
      out.push({
        phone,
        phoneStatus,
        name: leadDisplayName(l),
        contactId: null,
        leadId: l.id,
        archived: false,
      });
    }
  }
  // One row per phone: a person who is both a client and a lead gets one message.
  const byPhone = new Map<string, Recipient>();
  const noPhone: Recipient[] = [];
  for (const r of out) {
    if (!r.phone || r.phoneStatus !== "ok") {
      noPhone.push(r);
      continue;
    }
    const prev = byPhone.get(r.phone);
    if (!prev) byPhone.set(r.phone, r);
    else byPhone.set(r.phone, { ...prev, leadId: prev.leadId ?? r.leadId, contactId: prev.contactId ?? r.contactId, archived: prev.archived || r.archived });
  }
  return [...byPhone.values(), ...noPhone];
}

async function currentAllowList(tenantId: string): Promise<Set<string> | null> {
  const base = allowList({
    production: isProductionRuntime(),
    list: process.env.CAMPAIGN_ALLOWLIST ?? "",
    only: process.env.CAMPAIGN_ALLOWLIST_ONLY ?? "",
  });
  if (!base) return null;
  const rows = await prisma.campaignAllowPhone.findMany({ where: { tenantId }, select: { phone: true } });
  return mergeAllowList(base, rows.map((row) => row.phone));
}

/** Everything the skip rules need, fetched in bulk for a set of recipients. */
export async function recipientStates(
  tenantId: string,
  campaignId: string | null,
  recipients: Recipient[],
  now: Date,
): Promise<RecipientState[]> {
  const phones = [...new Set(recipients.map((r) => r.phone).filter(Boolean))];
  const variants = phones.flatMap((p) => [p, `+${p}`]);

  const [suppressed, recentSends, leadsByPhone] = await Promise.all([
    phones.length ? prisma.suppression.findMany({ where: { tenantId, phone: { in: phones } }, select: { phone: true } }) : [],
    phones.length
      ? prisma.campaignSend.findMany({
          where: {
            tenantId,
            phone: { in: phones },
            status: "sent",
            sentAt: { gte: new Date(now.getTime() - FREQUENCY_CAP_DAYS * DAY_MS) },
            ...(campaignId ? { NOT: { campaignId } } : {}),
          },
          select: { phone: true, sentAt: true },
        })
      : [],
    variants.length
      ? prisma.lead.findMany({ where: { tenantId, externalUserId: { in: variants } }, select: { id: true, externalUserId: true } })
      : [],
  ]);
  const suppressedSet = new Set(suppressed.map((s) => s.phone));
  const lastSent = new Map<string, Date>();
  for (const s of recentSends) {
    if (!s.sentAt) continue;
    const prev = lastSent.get(s.phone);
    if (!prev || prev < s.sentAt) lastSent.set(s.phone, s.sentAt);
  }
  const leadIdsForPhone = new Map<string, string[]>();
  for (const l of leadsByPhone) {
    const key = digits(l.externalUserId);
    leadIdsForPhone.set(key, [...(leadIdsForPhone.get(key) ?? []), l.id]);
  }

  const allLeadIds = new Set<string>();
  for (const r of recipients) {
    if (r.leadId) allLeadIds.add(r.leadId);
    for (const id of leadIdsForPhone.get(r.phone) ?? []) allLeadIds.add(id);
  }
  const ids = [...allLeadIds];
  const [leads, openTasks, liveRequests] = ids.length
    ? await Promise.all([
        prisma.lead.findMany({
          where: { tenantId, id: { in: ids } },
          select: {
            id: true,
            pipelineStage: true,
            lastLeadMessageAt: true,
            lastOutboundAt: true,
            conversations: { where: { status: "open" }, select: { id: true }, take: 1 },
          },
        }),
        prisma.hitlTask.findMany({ where: { tenantId, leadId: { in: ids }, status: "open" }, select: { leadId: true } }),
        prisma.request.findMany({
          where: { tenantId, leadId: { in: ids }, status: { in: ["pending", "approved"] }, OR: [{ startAt: null }, { startAt: { gte: now } }] },
          select: { leadId: true },
        }),
      ])
    : [[], [], []];
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const busy = new Set([...openTasks.map((t) => t.leadId), ...liveRequests.map((r) => r.leadId)]);
  const allow = await currentAllowList(tenantId);

  return recipients.map((r) => {
    const related = [...new Set([r.leadId, ...(leadIdsForPhone.get(r.phone) ?? [])].filter((x): x is string => Boolean(x)))];
    const rows = related.map((id) => leadById.get(id)).filter((l): l is NonNullable<typeof l> => Boolean(l));
    const lastConversationAt = rows
      .flatMap((l) => [l.lastLeadMessageAt, l.lastOutboundAt])
      .filter((d): d is Date => d != null)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return {
      phone: r.phone,
      phoneStatus: r.phoneStatus,
      suppressed: suppressedSet.has(r.phone),
      allowListed: allow ? allow.has(r.phone) : null,
      lastCampaignSentAt: lastSent.get(r.phone) ?? null,
      lastConversationAt,
      conversationOpen: rows.some((l) => l.conversations.length > 0),
      activeCase: related.some((id) => busy.has(id)),
      leadStage: rows.find((l) => r.leadId === l.id)?.pipelineStage ?? rows[0]?.pipelineStage ?? null,
      archived: r.archived,
    };
  });
}

export type PreviewPerson = {
  label: string;
  phone: string;
  /** null = would receive the message. */
  skipReason: SkipReason | null;
};

export type Preview = {
  total: number;
  eligible: number;
  skipped: Partial<Record<SkipReason, number>>;
  /** Eligible names (legacy string list for older clients). */
  sample: string[];
  /** First eligible + skipped people so the owner can see who is in / out. */
  people: PreviewPerson[];
  costUsd: number;
};

type CampaignForRun = {
  id: string;
  tenantId: string;
  audience: unknown;
  params: unknown;
  template: { category: string; text?: string; body?: string };
};

export type AudiencePerson = { id: string; name: string; contactId: string | null; leadId: string | null };

const AUDIENCE_PAGE = 20;

function paramWho(r: { name: string; mapped?: unknown }, businessName: string) {
  return { name: r.name, businessName, mapped: r.mapped };
}

/** Contact/lead payload for resolving template params at send time (live campaign.params). */
async function paramWhoBySend(
  tenantId: string,
  rows: { contactId: string | null; leadId: string | null }[],
): Promise<Map<string, { name: string; mapped?: unknown }>> {
  const out = new Map<string, { name: string; mapped?: unknown }>();
  const contactIds = [...new Set(rows.flatMap((r) => (r.contactId ? [r.contactId] : [])))];
  const leadIds = [...new Set(rows.flatMap((r) => (r.leadId ? [r.leadId] : [])))];
  if (contactIds.length) {
    const [contacts, read] = await Promise.all([
      prisma.contact.findMany({
        where: { tenantId, id: { in: contactIds } },
        select: { id: true, name: true, sourceId: true, mapped: true },
      }),
      messageReader(tenantId),
    ]);
    for (const c of contacts) out.set(`c:${c.id}`, { name: c.name, mapped: read(c.sourceId, c.mapped) });
  }
  if (leadIds.length) {
    const leads = await prisma.lead.findMany({
      where: { tenantId, id: { in: leadIds } },
      select: { id: true, displayName: true, fields: true, externalUserId: true },
    });
    for (const l of leads) out.set(`l:${l.id}`, { name: leadDisplayName(l), mapped: l.fields });
  }
  return out;
}

function liveParamsForRow(
  row: { contactId: string | null; leadId: string | null; name: string },
  specs: ReturnType<typeof parseParamSpecs>,
  biz: string,
  whoByKey: Map<string, { name: string; mapped?: unknown }>,
): string[] | null {
  const loaded =
    (row.contactId ? whoByKey.get(`c:${row.contactId}`) : undefined) ??
    (row.leadId ? whoByKey.get(`l:${row.leadId}`) : undefined);
  const who = { name: loaded?.name || row.name || "", mapped: loaded?.mapped };
  return resolveParams(specs, paramWho(who, biz));
}

async function businessName(tenantId: string): Promise<string> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
  return t?.name ?? "";
}

/** Who would get it right now, and why the rest would not. Nothing is written. */
export async function previewCampaign(campaign: CampaignForRun, now = new Date()): Promise<Preview | { error: "bad_audience" | "audience_too_large" }> {
  const audience = parseAudience(campaign.audience);
  if (!audience) return { error: "bad_audience" };
  const recipients = await resolveAudience(campaign.tenantId, audience, now, campaign.id);
  if (recipients === "audience_too_large") return { error: "audience_too_large" };
  const states = await recipientStates(campaign.tenantId, campaign.id, recipients, now);
  const specs = parseParamSpecs(campaign.params);
  const biz = await businessName(campaign.tenantId);
  const skipped: Partial<Record<SkipReason, number>> = {};
  const sample: string[] = [];
  const people: PreviewPerson[] = [];
  let eligible = 0;
  recipients.forEach((r, i) => {
    const reason = skipReasonFor(states[i], now) ?? (resolveParams(specs, paramWho(r, biz)) ? null : "missing_param");
    const label = r.name?.trim() || r.phone || "—";
    if (reason) {
      skipped[reason] = (skipped[reason] ?? 0) + 1;
      if (people.filter((p) => p.skipReason).length < 8) people.push({ label, phone: r.phone, skipReason: reason });
    } else {
      eligible += 1;
      const line = r.name?.trim() ? `${r.name.trim()} · ${r.phone}` : r.phone;
      if (sample.length < 8) sample.push(line);
      if (people.filter((p) => !p.skipReason).length < 8) people.push({ label, phone: r.phone, skipReason: null });
    }
  });
  return {
    total: recipients.length,
    eligible,
    skipped,
    sample,
    people,
    costUsd: estimateCostUsd(eligible, campaign.template.category),
  };
}

async function audienceRows(campaign: CampaignForRun, now: Date): Promise<
  | { ok: false; error: "bad_audience" | "audience_too_large" }
  | { ok: true; recipients: Recipient[]; states: RecipientState[]; specs: ParamSpec[]; biz: string }
> {
  const audience = parseAudience(campaign.audience);
  if (!audience) return { ok: false, error: "bad_audience" };
  // Preview must include people already frozen onto this campaign. Passing the
  // campaign id would exclude them and leave an empty list after confirm.
  const recipients = await resolveAudience(campaign.tenantId, audience, now);
  if (recipients === "audience_too_large") return { ok: false, error: "audience_too_large" };
  const states = await recipientStates(campaign.tenantId, campaign.id, recipients, now);
  const specs = parseParamSpecs(campaign.params);
  const biz = await businessName(campaign.tenantId);
  return { ok: true, recipients, states, specs, biz };
}

function pageOf(rows: AudiencePerson[], cursor: string | undefined, take: number) {
  const start = cursor ? Math.max(0, rows.findIndex((r) => r.id === cursor) + 1) : 0;
  const people = rows.slice(start, start + take);
  const last = people.at(-1);
  return { people, nextCursor: last && start + people.length < rows.length ? last.id : null };
}

/** Confirmed recipients already stored on the campaign. Null while it is still a draft. */
async function frozenAudiencePeople(
  campaign: CampaignForRun,
  reason?: "not_allowlisted" | null,
): Promise<AudiencePerson[] | null> {
  const total = await prisma.campaignSend.count({ where: { campaignId: campaign.id, tenantId: campaign.tenantId } });
  if (!total) return null;
  const rows = await prisma.campaignSend.findMany({
    where: {
      campaignId: campaign.id,
      tenantId: campaign.tenantId,
      ...(reason ? { skipReason: reason } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: { contactId: true, leadId: true, name: true },
  });
  return rows.flatMap((row) => {
    const id = row.contactId ?? row.leadId;
    if (!id) return [];
    return [{ id, name: row.name || id, contactId: row.contactId, leadId: row.leadId }];
  });
}

/** One page of the audience. `not_allowlisted` is the people the test list is blocking. */
export async function pageAudience(
  campaign: CampaignForRun,
  opts: { cursor?: string; take?: number; reason?: "not_allowlisted" | null },
  now = new Date(),
): Promise<{ people: AudiencePerson[]; nextCursor: string | null } | { error: "bad_audience" | "audience_too_large" }> {
  const take = Math.min(Math.max(opts.take ?? AUDIENCE_PAGE, 1), 50);
  const frozen = await frozenAudiencePeople(campaign, opts.reason);
  if (frozen) return pageOf(frozen, opts.cursor, take);

  const loaded = await audienceRows(campaign, now);
  if (!loaded.ok) return { error: loaded.error };
  const rows: AudiencePerson[] = [];
  loaded.recipients.forEach((r, i) => {
    const reason = skipReasonFor(loaded.states[i], now) ?? (resolveParams(loaded.specs, paramWho(r, loaded.biz)) ? null : "missing_param");
    if (opts.reason && reason !== opts.reason) return;
    const id = r.contactId ?? r.leadId;
    if (!id) return;
    rows.push({ id, name: r.name || id, contactId: r.contactId, leadId: r.leadId });
  });
  return pageOf(rows, opts.cursor, take);
}

/** The template filled for one person from the campaign's current param mapping. */
export async function fillAudienceMessage(
  campaign: CampaignForRun,
  who: { contactId?: string | null; leadId?: string | null },
  now = new Date(),
  /** Unsaved editor mapping. When set, it wins over the stored campaign params. */
  paramsOverride?: unknown,
): Promise<{ text: string } | { error: "bad_audience" | "audience_too_large" | "not_found" | "missing_param" }> {
  const textOf = campaign.template.text || campaign.template.body || "";
  const specs = parseParamSpecs(paramsOverride !== undefined ? paramsOverride : campaign.params);
  const [biz, read] = await Promise.all([businessName(campaign.tenantId), messageReader(campaign.tenantId)]);

  if (who.contactId) {
    const contact = await prisma.contact.findFirst({
      where: { id: who.contactId, tenantId: campaign.tenantId },
      select: { name: true, sourceId: true, mapped: true },
    });
    if (contact) {
      const values = resolveParams(specs, paramWho({ name: contact.name, mapped: read(contact.sourceId, contact.mapped) }, biz));
      if (!values) return { error: "missing_param" };
      return { text: previewText(textOf, values) };
    }
  }
  if (who.leadId) {
    const lead = await prisma.lead.findFirst({
      where: { id: who.leadId, tenantId: campaign.tenantId },
      select: { displayName: true, fields: true, externalUserId: true },
    });
    if (lead) {
      const values = resolveParams(specs, paramWho({ name: leadDisplayName(lead), mapped: lead.fields }, biz));
      if (!values) return { error: "missing_param" };
      return { text: previewText(textOf, values) };
    }
  }

  const send = await prisma.campaignSend.findFirst({
    where: {
      campaignId: campaign.id,
      tenantId: campaign.tenantId,
      OR: [
        ...(who.contactId ? [{ contactId: who.contactId }] : []),
        ...(who.leadId ? [{ leadId: who.leadId }] : []),
      ],
    },
    select: { contactId: true, leadId: true, name: true },
  });
  if (send?.contactId) {
    const contact = await prisma.contact.findFirst({
      where: { id: send.contactId, tenantId: campaign.tenantId },
      select: { name: true, sourceId: true, mapped: true },
    });
    const values = resolveParams(specs, paramWho({ name: contact?.name || send.name, mapped: contact ? read(contact.sourceId, contact.mapped) : undefined }, biz));
    if (!values) return { error: "missing_param" };
    return { text: previewText(textOf, values) };
  }
  if (send) {
    const values = resolveParams(specs, paramWho({ name: send.name }, biz));
    if (!values) return { error: "missing_param" };
    return { text: previewText(textOf, values) };
  }

  const loaded = await audienceRows(campaign, now);
  if (!loaded.ok) return { error: loaded.error };
  const hit = loaded.recipients.find(
    (r) => (who.contactId && r.contactId === who.contactId) || (who.leadId && r.leadId === who.leadId),
  );
  if (!hit) return { error: "not_found" };
  const values = resolveParams(specs, paramWho(hit, biz));
  if (!values) return { error: "missing_param" };
  return { text: previewText(textOf, values) };
}

// ─── Worker ─────────────────────────────────────────────────────────────────

export type PrepareResult =
  | { go: true; budget: number }
  | { go: false; reason: "not_due" | "not_runnable" | "quiet_hours" | "daily_ceiling" | "paused" | "done" | "waiting_for_clients" | "waiting_follow_up" | "gone" };

const RUNNABLE = ["scheduled", "sending"] as const;

/** Status change only while the campaign is still scheduled or sending. A pause or cancel that landed first is left alone. */
async function markRunnable(tenantId: string, campaignId: string, data: Prisma.CampaignUpdateManyMutationInput): Promise<boolean> {
  const res = await prisma.campaign.updateMany({ where: { id: campaignId, tenantId, status: { in: [...RUNNABLE] } }, data });
  return res.count > 0;
}

async function pause(tenantId: string, campaignId: string, reason: string): Promise<boolean> {
  const changed = await markRunnable(tenantId, campaignId, { status: "paused", pauseReason: reason });
  if (changed) console.log(JSON.stringify({ msg: "campaigns.paused", tenantId, campaignId, reason }));
  return changed;
}

/** Accepted by Zernio (awaiting delivery webhook) or confirmed delivered. */
function countedTowardCeiling(sentAtGte: Date): Record<string, unknown> {
  return {
    sentAt: { gte: sentAtGte },
    OR: [
      { status: "sent" },
      { status: "sending", providerConversationId: { not: "" } },
    ],
  };
}

async function sentTodayCount(tenantId: string, now: Date, tz: string): Promise<number> {
  return prisma.campaignSend.count({
    where: { tenantId, ...countedTowardCeiling(startOfZonedDay(now, tz)) },
  });
}

async function sentCount(campaignId: string): Promise<number> {
  return prisma.campaignSend.count({
    where: {
      campaignId,
      OR: [
        { status: "sent" },
        { status: "sending", providerConversationId: { not: "" } },
      ],
    },
  });
}

/** Re-read the template's status from Meta. A template that is no longer approved pauses the campaign. */
async function templateStillApproved(t: { id: string; accountId: string; name: string; language: string; status: string }): Promise<boolean> {
  if (!zernioConfigured()) return isSendable(t.status);
  try {
    const live = await listWhatsAppTemplates(t.accountId);
    const found = live.find((l) => l.name === t.name && l.language === t.language);
    const status = found ? normalizeTemplateStatus(found.status) : "DISABLED";
    if (status !== t.status) await prisma.whatsAppTemplate.update({ where: { id: t.id }, data: { status } });
    return isSendable(status);
  } catch {
    // Meta unreachable: trust the stored status rather than stall; sends fail loudly if it changed.
    return isSendable(t.status);
  }
}

type ClockRow = {
  id: string;
  tenantId: string;
  campaignId: string;
  phone: string;
  name: string;
  contactId: string | null;
  leadId: string | null;
  status: string;
  params: unknown;
  sentAt: Date | null;
  startedAt: Date | null;
  escalatedAt: Date | null;
  reminderClaimedAt: Date | null;
  reminderSentAt: Date | null;
  remindersSent: number;
};

/** How many due reminders, escalations, or unknown tasks one run handles. The next tick continues with the rest. */
const FOLLOW_UP_BATCH = 200;

/** People still silent after the opener and `reminders` reminders, with the next step not started. */
function silentWhere(campaignId: string, tenantId: string, steps: FollowUpStep[], reminders: number): Record<string, unknown> {
  // The last stage also holds people who got more reminders than the campaign has now.
  const last = reminders >= sendSteps(steps).length;
  return {
    campaignId,
    tenantId,
    status: "sent",
    startedAt: null,
    escalatedAt: null,
    reminderClaimedAt: null,
    remindersSent: last ? { gte: reminders } : reminders,
  };
}

/** Silence is counted from the last message: the latest reminder, or the opener when none went out. */
function silentSince(cutoff: Date): Record<string, unknown> {
  return {
    OR: [
      { reminderSentAt: { lte: cutoff } },
      { reminderSentAt: null, sentAt: { lte: cutoff } },
    ],
  };
}

/** People whose reminder number `index` (0 is the first) is due now. */
function dueReminderWhere(campaignId: string, tenantId: string, steps: FollowUpStep[], index: number, now: Date): Record<string, unknown> {
  return { ...silentWhere(campaignId, tenantId, steps, index), ...silentSince(new Date(now.getTime() - sendSteps(steps)[index].delayMs)) };
}

/** People whose silence has reached the escalate step. */
function dueEscalateWhere(campaignId: string, tenantId: string, steps: FollowUpStep[], now: Date): Record<string, unknown> | null {
  const escalate = escalateStepOf(steps);
  if (!escalate) return null;
  return { ...silentWhere(campaignId, tenantId, steps, sendSteps(steps).length), ...silentSince(new Date(now.getTime() - escalate.delayMs)) };
}

/** A claim with no result is unknown. One advisor task, and it is not queued again. */
async function settleUnknownClaims(tenantId: string, campaignId: string, now: Date): Promise<void> {
  const stale = new Date(now.getTime() - STUCK_SENDING_MS);
  // A reminder recorded by the previous release has no count and an open claim. It was the first one.
  await prisma.campaignSend.updateMany({
    where: { tenantId, campaignId, remindersSent: 0, reminderSentAt: { not: null } },
    data: { remindersSent: 1, reminderClaimedAt: null },
  });
  await prisma.campaignSend.updateMany({
    where: { tenantId, campaignId, status: "sending", startedAt: null, updatedAt: { lt: stale } },
    data: { status: "unknown" },
  });
  await prisma.campaignSend.updateMany({
    where: { tenantId, campaignId, status: "sent", startedAt: null, reminderClaimedAt: { lt: stale } },
    data: { status: "unknown" },
  });
  const unknown = await prisma.campaignSend.findMany({
    where: { campaignId, tenantId, status: "unknown", escalatedAt: null },
    orderBy: { updatedAt: "asc" },
    take: FOLLOW_UP_BATCH,
  });
  for (const row of unknown) {
    await openCampaignTask(tenantId, row as ClockRow, "campaign_send_unknown");
    await prisma.campaignSend.updateMany({ where: { id: row.id, tenantId, escalatedAt: null }, data: { escalatedAt: now } });
  }
}

/** Still no reply after the last message and the escalate step's delay. */
async function escalateDue(tenantId: string, campaignId: string, rawSteps: unknown, now: Date): Promise<void> {
  const where = dueEscalateWhere(campaignId, tenantId, parseFollowUps(rawSteps), now);
  if (!where) return;
  const rows = (await prisma.campaignSend.findMany({
    where,
    orderBy: { sentAt: "asc" },
    take: FOLLOW_UP_BATCH,
  })) as ClockRow[];
  for (const row of rows) {
    const claimed = await prisma.campaignSend.updateMany({
      where: { id: row.id, tenantId, escalatedAt: null, startedAt: null },
      data: { escalatedAt: now },
    });
    if (claimed.count === 0) continue;
    await openCampaignTask(tenantId, row, "campaign_no_start");
  }
}

async function countDueReminders(campaignId: string, tenantId: string, steps: FollowUpStep[], now: Date): Promise<number> {
  let due = 0;
  for (const index of sendSteps(steps).keys()) {
    due += await prisma.campaignSend.count({ where: dueReminderWhere(campaignId, tenantId, steps, index, now) });
  }
  return due;
}

async function remindersDue(campaignId: string, tenantId: string, steps: FollowUpStep[], now: Date): Promise<boolean> {
  return (await countDueReminders(campaignId, tenantId, steps, now)) > 0;
}

/** A real send whose opener is not on the conversation yet. A dry-run is not one of these. */
function missingThreadWhere(campaignId: string, tenantId: string): Record<string, unknown> {
  return {
    campaignId,
    tenantId,
    status: "sent",
    threadRecordedAt: null,
    sentAt: { not: null },
    error: { not: "dry_run" },
  };
}

async function threadsMissing(campaignId: string, tenantId: string): Promise<boolean> {
  const row = await prisma.campaignSend.findFirst({ where: missingThreadWhere(campaignId, tenantId), select: { id: true } });
  return Boolean(row);
}

async function unknownNeedsTask(campaignId: string, tenantId: string): Promise<boolean> {
  const row = await prisma.campaignSend.findFirst({
    where: { campaignId, tenantId, status: "unknown", escalatedAt: null },
    select: { id: true },
  });
  return Boolean(row);
}

/** Someone silent still has a step ahead. With no advisor task, the last reminder ends the sequence. */
async function followUpsWaiting(campaignId: string, tenantId: string, steps: FollowUpStep[]): Promise<boolean> {
  if (!steps.length) return false;
  const waiting = await prisma.campaignSend.findFirst({
    where: {
      campaignId,
      tenantId,
      status: "sent",
      startedAt: null,
      escalatedAt: null,
      ...(escalateStepOf(steps) ? {} : { remindersSent: { lt: sendSteps(steps).length } }),
    },
    select: { id: true },
  });
  return Boolean(waiting);
}

const TASK_SUMMARY = {
  campaign_send_unknown: "לא ברור אם הודעת הקמפיין נשלחה. לא נשלח שוב אוטומטית. כדאי לבדוק וליצור קשר.",
  campaign_no_start: "קיבל את הודעות הקמפיין ועוד לא ענה. כדאי ליצור קשר.",
} as const;

async function openCampaignTask(tenantId: string, row: ClockRow, reason: keyof typeof TASK_SUMMARY): Promise<void> {
  const thread = await ensureCampaignThread(tenantId, row, "");
  if (!thread) return;
  const existing = await prisma.hitlTask.findFirst({
    where: { tenantId, conversationId: thread.conversationId, reason, status: "open" },
    select: { id: true },
  });
  if (existing) return;
  await prisma.hitlTask.create({
    data: {
      tenantId,
      conversationId: thread.conversationId,
      leadId: thread.leadId,
      type: "more_info",
      reason,
      payload: { summary: TASK_SUMMARY[reason], kind: reason },
      status: "open",
    },
  });
}

/**
 * Campaign messages live in the lead's open conversation, so a later reply does not get a second greeting.
 * The message row is written only when `text` is a template Zernio already accepted, with its variables filled in.
 */
export async function ensureCampaignThread(
  tenantId: string,
  row: { id: string; phone: string; name: string; leadId: string | null; contactId?: string | null; sentAt?: Date | null },
  text: string,
  /** 1 or 2 for a reminder. Omitted for the opener. */
  reminder?: number,
): Promise<{ leadId: string; conversationId: string } | null> {
  const channel = await prisma.channelConnection.findFirst({
    where: { tenantId, provider: "whatsapp", enabled: true },
    select: { id: true, agentId: true },
  });
  if (!channel?.agentId) return null;
  let lead = row.leadId
    ? await prisma.lead.findFirst({ where: { id: row.leadId, tenantId }, select: { id: true } })
    : null;
  if (!lead) {
    lead = await prisma.lead.findFirst({
      where: { tenantId, channelId: channel.id, externalUserId: row.phone },
      select: { id: true },
    });
  }
  if (!lead) {
    lead = await prisma.lead.create({
      data: {
        tenantId,
        channelId: channel.id,
        externalUserId: row.phone,
        displayName: row.name || row.phone,
        fields: { phone: row.phone },
      },
      select: { id: true },
    });
  }
  let conversation = await prisma.conversation.findFirst({
    where: { tenantId, leadId: lead.id, status: "open" },
    select: { id: true },
  });
  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        tenantId,
        leadId: lead.id,
        channelId: channel.id,
        agentId: channel.agentId,
        status: "open",
        flowState: "talk",
        flowVersion: 1,
        lifecycleReason: "campaign",
      },
      select: { id: true },
    });
  }
  if (text.trim()) {
    const providerMessageId = reminder ? `campaign-${row.id}-r${reminder}` : `campaign-${row.id}`;
    const existing = await prisma.message.findFirst({ where: { tenantId, providerMessageId }, select: { id: true } });
    if (!existing) {
      await prisma.message.create({
        data: {
          tenantId,
          conversationId: conversation.id,
          role: "agent",
          text,
          providerMessageId,
          // The opener may be recorded after the person already answered. It still comes first.
          ...(!reminder && row.sentAt ? { createdAt: row.sentAt } : {}),
        },
      });
    }
    if (!reminder) await prisma.campaignSend.updateMany({ where: { id: row.id, tenantId }, data: { threadRecordedAt: new Date() } });
  }
  if (row.leadId !== lead.id) {
    await prisma.campaignSend.updateMany({ where: { id: row.id, tenantId }, data: { leadId: lead.id } });
  }
  if (row.contactId) {
    await prisma.contact.updateMany({ where: { id: row.contactId, tenantId, leadId: null }, data: { leadId: lead.id } });
  }
  return { leadId: lead.id, conversationId: conversation.id };
}

/** The variable values a send stored on its row. */
export function sentParams(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
}

/** A later run copies the opener onto the conversation when the write failed after Zernio accepted it. */
async function attachMissingThreads(tenantId: string, campaignId: string, text: string): Promise<void> {
  if (!text.trim()) return;
  const rows = (await prisma.campaignSend.findMany({
    where: missingThreadWhere(campaignId, tenantId),
    orderBy: { sentAt: "asc" },
    take: FOLLOW_UP_BATCH,
  })) as ClockRow[];
  for (const row of rows) {
    try {
      await ensureCampaignThread(tenantId, row, previewText(text, sentParams(row.params)));
    } catch (err) {
      console.error("[campaigns] thread", err instanceof Error ? err.message : err);
    }
  }
}

/** Gatekeeping before any send: add-on, terms, declaration, number, template, time, budget. Materializes the audience once. */
export async function prepareCampaignRun(tenantId: string, campaignId: string, now = new Date()): Promise<PrepareResult> {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, tenantId },
    include: { template: true, declaration: { select: { id: true } }, tenant: { select: { timezone: true, name: true } } },
  });
  if (!campaign) return { go: false, reason: "gone" };
  if (campaign.status === "paused") return { go: false, reason: "paused" };
  if (campaign.status !== "scheduled" && campaign.status !== "sending") return { go: false, reason: "not_runnable" };
  if (!campaign.scheduledAt || campaign.scheduledAt > now) return { go: false, reason: "not_due" };

  await settleUnknownClaims(tenantId, campaignId, now);
  await escalateDue(tenantId, campaignId, campaign.followUps, now);
  await attachMissingThreads(tenantId, campaignId, campaign.template.text ?? "");

  const settings = settingsFromRow(await prisma.tenantCampaignSettings.findUnique({ where: { tenantId } }));
  if (!settings.enabled || !termsAccepted(settings)) {
    return (await pause(tenantId, campaignId, "addon_off")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
  }
  if (!campaign.declaration) {
    // Never reachable through the API (confirm writes both together); refuse anyway.
    return (await pause(tenantId, campaignId, "no_declaration")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
  }
  const account = await tenantWhatsAppAccount(tenantId);
  if (!account || account.accountId !== campaign.template.accountId) {
    return (await pause(tenantId, campaignId, "no_whatsapp")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
  }
  const tz = campaign.tenant.timezone || "Asia/Jerusalem";
  if (!inSendWindow(now, tz, campaignSendWindow(campaign.sendWindow))) {
    if (!(await markRunnable(tenantId, campaignId, { waitReason: "quiet_hours" }))) return { go: false, reason: "not_runnable" };
    return { go: false, reason: "quiet_hours" };
  }
  if (!(await templateStillApproved(campaign.template))) {
    return (await pause(tenantId, campaignId, "template_not_approved")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
  }
  for (const step of parseFollowUps(campaign.followUps)) {
    if (!step.templateId) continue;
    const follow = await prisma.whatsAppTemplate.findFirst({ where: { id: step.templateId, tenantId } });
    if (!follow || !(await templateStillApproved(follow))) {
      return (await pause(tenantId, campaignId, "template_not_approved")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
    }
  }

  if (!campaign.materializedAt) {
    const overflow = await materialize(campaign, now);
    if (overflow === "audience_too_large") {
      return (await pause(tenantId, campaignId, "audience_too_large")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
    }
  }
  const live = await prisma.campaign.findFirst({ where: { id: campaignId, tenantId }, select: { status: true } });
  if (live?.status === "canceled") {
    await prisma.campaignSend.updateMany({ where: { campaignId, tenantId, status: "queued" }, data: { status: "skipped", skipReason: "canceled" } });
    return { go: false, reason: "not_runnable" };
  }
  if (live?.status !== "scheduled" && live?.status !== "sending") return { go: false, reason: "not_runnable" };

  const audience = parseAudience(campaign.audience);
  if (audience && followsSource(audience)) await appendAudience(campaign, now);

  const [sentToday, sentTotal] = await Promise.all([sentTodayCount(tenantId, now, tz), sentCount(campaignId)]);
  let batchStartAt = campaign.batchStartAt;
  if (campaign.resetBatch) {
    batchStartAt = sentTotal;
    if (!(await markRunnable(tenantId, campaignId, { batchStartAt, resetBatch: false }))) return { go: false, reason: "not_runnable" };
  }
  const { budget, limitedBy } = sendBudget({
    dailyCeiling: settings.dailySendCeiling,
    sentToday,
    batchSize: campaign.batchSize,
    sentInBatch: sentTotal - batchStartAt,
    maxSendsPerRun: settings.maxSendsPerRun,
  });
  const queued = await prisma.campaignSend.count({ where: { campaignId, status: "queued" } });
  const steps = parseFollowUps(campaign.followUps);
  const dueReminders = await remindersDue(campaignId, tenantId, steps, now);
  if (queued === 0 && !dueReminders) {
    if (await followUpsWaiting(campaignId, tenantId, steps)) {
      const waiting = await markRunnable(tenantId, campaignId, { status: "scheduled", waitReason: "waiting_follow_up" });
      return waiting ? { go: false, reason: "waiting_follow_up" } : { go: false, reason: "not_runnable" };
    }
    if (await unknownNeedsTask(campaignId, tenantId) || (await threadsMissing(campaignId, tenantId))) {
      const waiting = await markRunnable(tenantId, campaignId, { status: "scheduled", waitReason: "" });
      return waiting ? { go: false, reason: "waiting_follow_up" } : { go: false, reason: "not_runnable" };
    }
    if (audience && followsSource(audience)) {
      const waiting = await markRunnable(tenantId, campaignId, { status: "scheduled", waitReason: "waiting_for_clients" });
      return waiting ? { go: false, reason: "waiting_for_clients" } : { go: false, reason: "not_runnable" };
    }
    return (await markRunnable(tenantId, campaignId, { status: "done", waitReason: "" })) ? { go: false, reason: "done" } : { go: false, reason: "not_runnable" };
  }
  if (limitedBy === "batch") {
    return (await pause(tenantId, campaignId, "batch_done")) ? { go: false, reason: "paused" } : { go: false, reason: "not_runnable" };
  }
  if (budget === 0) {
    if (!(await markRunnable(tenantId, campaignId, { waitReason: "daily_ceiling", status: "sending" }))) return { go: false, reason: "not_runnable" };
    return { go: false, reason: "daily_ceiling" };
  }
  if (!(await markRunnable(tenantId, campaignId, { status: "sending", waitReason: "" }))) return { go: false, reason: "not_runnable" };
  return { go: true, budget };
}

type SendWriter = Prisma.TransactionClient | typeof prisma;

function structuralSkip(r: Recipient, params: string[] | null): SkipReason | null {
  if (r.phoneStatus === "missing" || (!r.phone && r.phoneStatus === "ok")) return "no_phone";
  if (r.phoneStatus === "invalid") return "invalid_phone";
  if (!params) return "missing_param";
  return null;
}

function toSendRows(
  campaign: { id: string; tenantId: string },
  recipients: Recipient[],
  reasonFor: (r: Recipient, i: number) => SkipReason | null,
  paramsFor: (r: Recipient) => string[] | null,
) {
  return recipients.map((r, i) => {
    const params = paramsFor(r);
    const reason = reasonFor(r, i);
    return {
      tenantId: campaign.tenantId,
      campaignId: campaign.id,
      // Rows with no phone still get a unique key so they are counted as skipped.
      phone: r.phone || `none:${r.contactId ?? r.leadId ?? i}`,
      name: r.name,
      contactId: r.contactId,
      leadId: r.leadId,
      status: reason ? "skipped" : "queued",
      skipReason: reason ?? "",
      params: params ?? [],
    };
  });
}

async function insertSendRows(db: SendWriter, rows: ReturnType<typeof toSendRows>) {
  for (let i = 0; i < rows.length; i += 1000) {
    await db.campaignSend.createMany({ data: rows.slice(i, i + 1000), skipDuplicates: true });
  }
}

/**
 * Freeze who can receive this campaign. Structural skips (no phone, invalid phone,
 * empty template value) are skipped rows. Everyone else is queued; time-varying
 * rules are applied when the chunk sends. Nothing here is committed until the caller commits.
 */
export async function freezeAudience(
  tx: Prisma.TransactionClient,
  campaign: CampaignForRun & { tenant: { name: string } },
  now: Date,
): Promise<"audience_too_large" | "bad_audience" | null> {
  const audience = parseAudience(campaign.audience);
  if (!audience) return "bad_audience";
  const recipients = await resolveAudience(campaign.tenantId, audience, now, campaign.id);
  if (recipients === "audience_too_large") return "audience_too_large";
  const specs = parseParamSpecs(campaign.params);
  const rows = toSendRows(
    campaign,
    recipients,
    (r) => structuralSkip(r, resolveParams(specs, paramWho(r, campaign.tenant.name))),
    (r) => resolveParams(specs, paramWho(r, campaign.tenant.name)),
  );
  await insertSendRows(tx, rows);
  return null;
}

/**
 * Add people the source has synced since the last run. People already stored on this
 * campaign are left as they are. At most one cap of new rows per run; the rest wait.
 * Does not move materializedAt.
 */
async function appendAudience(campaign: CampaignForRun & { tenant: { name: string } }, now: Date): Promise<void> {
  const audience = parseAudience(campaign.audience);
  if (!audience || !followsSource(audience)) return;
  const recipients = await resolveAudience(campaign.tenantId, audience, now, campaign.id, "take");
  if (recipients === "audience_too_large" || recipients.length === 0) return;
  const specs = parseParamSpecs(campaign.params);
  const rows = toSendRows(
    campaign,
    recipients,
    (r) => structuralSkip(r, resolveParams(specs, paramWho(r, campaign.tenant.name))),
    (r) => resolveParams(specs, paramWho(r, campaign.tenant.name)),
  );
  await insertSendRows(prisma, rows);
}

/** Fallback for a campaign confirmed before rows were frozen. Applies every skip rule. Safe to repeat. */
async function materialize(campaign: CampaignForRun & { tenant: { name: string } }, now: Date): Promise<"audience_too_large" | null> {
  const audience = parseAudience(campaign.audience);
  const resolved = audience ? await resolveAudience(campaign.tenantId, audience, now, campaign.id) : [];
  if (resolved === "audience_too_large") return "audience_too_large";
  const states = await recipientStates(campaign.tenantId, campaign.id, resolved, now);
  const specs = parseParamSpecs(campaign.params);
  const rows = toSendRows(
    campaign,
    resolved,
    (r, i) => skipReasonFor(states[i], now) ?? (resolveParams(specs, paramWho(r, campaign.tenant.name)) ? null : "missing_param"),
    (r) => resolveParams(specs, paramWho(r, campaign.tenant.name)),
  );
  await insertSendRows(prisma, rows);
  await markRunnable(campaign.tenantId, campaign.id, { materializedAt: now });
  return null;
}

async function archivedByContact(tenantId: string, contactIds: string[]): Promise<Map<string, boolean>> {
  const ids = [...new Set(contactIds)];
  if (!ids.length) return new Map();
  const contacts = await prisma.contact.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, mapped: true, source: { select: { kind: true } } },
  });
  const out = new Map<string, boolean>();
  for (const c of contacts) {
    const field = getConnector(c.source.kind)?.archivedField;
    const mapped = (c.mapped ?? {}) as Record<string, unknown>;
    out.set(c.id, field ? isArchivedValue(mapped[field]) : false);
  }
  return out;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type ChunkResult = {
  sent: number;
  skipped: number;
  failed: number;
  attempted: number;
  queuedLeft: number;
  /** Wall clock of this chunk, including the pause between sends. */
  elapsedMs: number;
  /** Work on each row, excluding that pause. */
  processMs: number;
  /** Rows this chunk decided: sent, failed, or skipped. */
  rows: number;
  /** Reminders still due after this chunk. */
  followUpsLeft: number;
};

export type SendChunkDeps = {
  /** Pause between recipients. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Send up to `limit` queued rows. Each row is re-checked against the skip rules
 * first (someone may have opted out or replied since), then claimed with a
 * conditional update so a retried step cannot send it twice.
 */
export async function sendCampaignChunk(
  tenantId: string,
  campaignId: string,
  limit: number,
  now = new Date(),
  deps?: SendChunkDeps,
): Promise<ChunkResult> {
  const sleep = deps?.sleep ?? defaultSleep;
  const chunkStarted = Date.now();
  const result: ChunkResult = { sent: 0, skipped: 0, failed: 0, attempted: 0, queuedLeft: 0, elapsedMs: 0, processMs: 0, rows: 0, followUpsLeft: 0 };
  const finish = (): ChunkResult => {
    result.elapsedMs = Date.now() - chunkStarted;
    return result;
  };
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, tenantId },
    include: { template: true, tenant: { select: { timezone: true, name: true } } },
  });
  if (!campaign || campaign.status !== "sending") return finish();
  if (!inSendWindow(now, campaign.tenant.timezone || "Asia/Jerusalem", campaignSendWindow(campaign.sendWindow))) return finish();

  const rows = await prisma.campaignSend.findMany({
    where: { campaignId, tenantId, status: "queued", startedAt: null },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  const archived = await archivedByContact(
    tenantId,
    rows.flatMap((r) => (r.contactId ? [r.contactId] : [])),
  );
  const states = await recipientStates(
    tenantId,
    campaignId,
    rows.map((r) => ({
      phone: r.phone.startsWith("none:") ? "" : r.phone,
      phoneStatus: r.phone.startsWith("none:") ? "missing" : "ok",
      name: r.name,
      contactId: r.contactId,
      leadId: r.leadId,
      archived: r.contactId ? (archived.get(r.contactId) ?? false) : false,
    })),
    now,
  );
  const specs = parseParamSpecs(campaign.params);
  const whoByKey = await paramWhoBySend(tenantId, rows);
  const biz = campaign.tenant.name;
  const dryRun = !zernioConfigured() && !isProductionRuntime();

  for (let i = 0; i < rows.length; i++) {
    const live = await prisma.campaign.findFirst({ where: { id: campaignId, tenantId }, select: { status: true } });
    if (live?.status !== "sending") break;
    const rowStarted = Date.now();
    const row = rows[i];
    const params = liveParamsForRow(row, specs, biz, whoByKey);
    const reason = skipReasonFor(states[i], now) ?? (params ? null : "missing_param");
    if (reason) {
      await prisma.campaignSend.updateMany({
        where: { id: row.id, tenantId, status: "queued" },
        data: { status: "skipped", skipReason: reason },
      });
      result.skipped += 1;
      result.rows += 1;
      result.processMs += Date.now() - rowStarted;
    } else {
      const claimed = await prisma.campaignSend.updateMany({
        where: { id: row.id, tenantId, status: "queued" },
        data: { status: "sending" },
      });
      if (claimed.count !== 0) {
        result.attempted += 1;
        result.rows += 1;
        try {
          const res = dryRun
            ? { conversationId: "dry-run" }
            : await sendWhatsAppTemplate({
                accountId: campaign.template.accountId,
                phone: row.phone,
                template: { name: campaign.template.name, language: campaign.template.language },
                params: params!,
              });
          // Real sends stay `sending` until message.delivered / message.failed.
          // Dry-run has no webhook, so it is marked sent immediately.
          await prisma.campaignSend.updateMany({
            where: { id: row.id, tenantId },
            data: {
              status: dryRun ? "sent" : "sending",
              sentAt: new Date(),
              providerConversationId: res.conversationId,
              error: dryRun ? "dry_run" : "",
              params: params!,
            },
          });
          result.sent += 1;
        } catch (err) {
          const { packWaSendErrorFromUnknown } = await import("./whatsapp-send-errors");
          await prisma.campaignSend.updateMany({
            where: { id: row.id, tenantId },
            data: { status: "failed", error: packWaSendErrorFromUnknown(err), params: params! },
          });
          result.failed += 1;
        }
        result.processMs += Date.now() - rowStarted;
      }
    }
    const gap = campaign.sendGapMs ?? CAMPAIGN_SEND_GAP_DEFAULT_MS;
    if (i < rows.length - 1) await sleep(Math.min(CAMPAIGN_SEND_GAP_MAX_MS, Math.max(CAMPAIGN_SEND_GAP_MIN_MS, gap)));
  }
  await sendDueReminders(tenantId, campaign, Math.max(0, limit - result.attempted), now, dryRun, result);
  result.queuedLeft = await prisma.campaignSend.count({ where: { campaignId, status: "queued", startedAt: null } });
  result.followUpsLeft = await countDueReminders(campaignId, tenantId, parseFollowUps(campaign.followUps), now);
  return finish();
}

/** When the person last wrote after the opener. Catches a reply whose own bookkeeping failed. */
async function replySinceOpener(tenantId: string, row: ClockRow): Promise<Date | null> {
  if (!row.sentAt) return null;
  const leads = await prisma.lead.findMany({
    where: { tenantId, OR: [{ externalUserId: { in: [row.phone, `+${row.phone}`] } }, ...(row.leadId ? [{ id: row.leadId }] : [])] },
    select: { id: true },
  });
  if (!leads.length) return null;
  const conversations = await prisma.conversation.findMany({
    where: { tenantId, leadId: { in: leads.map((l) => l.id) } },
    select: { id: true },
  });
  const reply = await prisma.message.findFirst({
    where: { tenantId, conversationId: { in: conversations.map((c) => c.id) }, role: "lead", createdAt: { gt: row.sentAt } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return reply?.createdAt ?? null;
}

type ReminderCampaign = { id: string; followUps: unknown; params: unknown; tenant: { name: string } };

/** Reminders that are due, inside the same budget as the openers. Each one uses its own template and variables. */
async function sendDueReminders(
  tenantId: string,
  campaign: ReminderCampaign,
  limit: number,
  now: Date,
  dryRun: boolean,
  result: ChunkResult,
): Promise<void> {
  const steps = parseFollowUps(campaign.followUps);
  let left = limit;
  for (const [index, step] of sendSteps(steps).entries()) {
    if (left <= 0) return;
    const template = await prisma.whatsAppTemplate.findFirst({ where: { id: step.templateId!, tenantId } });
    if (!template || !isSendable(template.status)) continue;
    const rows = (await prisma.campaignSend.findMany({
      where: dueReminderWhere(campaign.id, tenantId, steps, index, now),
      orderBy: { sentAt: "asc" },
      take: left,
    })) as ClockRow[];
    const specs = step.params ?? parseParamSpecs(campaign.params);
    const whoByKey = await paramWhoBySend(tenantId, rows);
    for (const row of rows) {
      const params = liveParamsForRow(row, specs, campaign.tenant.name, whoByKey);
      if (await sendReminder(tenantId, { row, reminder: index + 1, template, params, steps, now, dryRun }, result)) left -= 1;
    }
  }
}

/** One reminder to one person. True when a send was attempted. */
async function sendReminder(
  tenantId: string,
  opts: {
    row: ClockRow;
    reminder: number;
    template: { accountId: string; name: string; language: string; text: string };
    params: string[] | null;
    steps: FollowUpStep[];
    now: Date;
    dryRun: boolean;
  },
  result: ChunkResult,
): Promise<boolean> {
  const { row, reminder, template, params, steps, now, dryRun } = opts;
  const own = { id: row.id, tenantId };
  const claimed = await prisma.campaignSend.updateMany({
    where: { ...own, status: "sent", startedAt: null, escalatedAt: null, reminderClaimedAt: null, remindersSent: reminder - 1 },
    data: { reminderClaimedAt: now },
  });
  if (claimed.count === 0) return false;

  // Checked after the claim, as close to the send as possible.
  const suppressed = await prisma.suppression.findFirst({ where: { tenantId, phone: row.phone }, select: { id: true } });
  const repliedAt = await replySinceOpener(tenantId, row);
  if (suppressed || repliedAt) {
    await prisma.campaignSend.updateMany({
      where: own,
      data: { startedAt: now, reminderClaimedAt: null, ...(repliedAt ? { repliedAt, lastReplyAt: repliedAt } : {}) },
    });
    return false;
  }
  if (!params) {
    // Nothing to put in a variable. The sequence ends here, with the advisor task when the campaign has one.
    await prisma.campaignSend.updateMany({ where: own, data: { escalatedAt: now, reminderClaimedAt: null, error: "reminder_missing_param" } });
    if (escalateStepOf(steps)) await openCampaignTask(tenantId, row, "campaign_no_start");
    return false;
  }

  result.attempted += 1;
  result.rows += 1;
  try {
    const res = dryRun
      ? { conversationId: "dry-run" }
      : await sendWhatsAppTemplate({
          accountId: template.accountId,
          phone: row.phone,
          template: { name: template.name, language: template.language },
          params,
        });
    await prisma.campaignSend.updateMany({
      where: own,
      data: { reminderSentAt: new Date(), remindersSent: reminder, reminderClaimedAt: null, providerConversationId: res.conversationId },
    });
    result.sent += 1;
  } catch (err) {
    const { packWaSendErrorFromUnknown } = await import("./whatsapp-send-errors");
    await prisma.campaignSend.updateMany({ where: own, data: { status: "unknown", error: packWaSendErrorFromUnknown(err) } });
    result.failed += 1;
    return true;
  }
  if (!dryRun) {
    try {
      await ensureCampaignThread(tenantId, row, previewText(template.text ?? "", params), reminder);
    } catch (err) {
      console.error("[campaigns] reminder thread", err instanceof Error ? err.message : err);
    }
  }
  return true;
}

/** After a run: waiting_for_clients when the source still feeds; done when the audience is frozen; paused when the batch is used up. */
export async function finishCampaignRun(tenantId: string, campaignId: string): Promise<string> {
  const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, tenantId } });
  if (!campaign || campaign.status !== "sending") return campaign?.status ?? "gone";
  const [queued, sentTotal] = await Promise.all([
    prisma.campaignSend.count({ where: { campaignId, status: "queued" } }),
    sentCount(campaignId),
  ]);
  if (queued === 0) {
    if (
      (await followUpsWaiting(campaignId, tenantId, parseFollowUps(campaign.followUps))) ||
      (await unknownNeedsTask(campaignId, tenantId)) ||
      (await threadsMissing(campaignId, tenantId))
    ) {
      if (!(await markRunnable(tenantId, campaignId, { status: "scheduled", waitReason: "waiting_follow_up" }))) {
        const current = await prisma.campaign.findFirst({ where: { id: campaignId, tenantId }, select: { status: true } });
        return current?.status ?? "gone";
      }
      return "scheduled";
    }
    const audience = parseAudience(campaign.audience);
    if (audience && followsSource(audience)) {
      if (!(await markRunnable(tenantId, campaignId, { status: "scheduled", waitReason: "waiting_for_clients" }))) {
        const current = await prisma.campaign.findFirst({ where: { id: campaignId, tenantId }, select: { status: true } });
        return current?.status ?? "gone";
      }
      return "scheduled";
    }
    if (!(await markRunnable(tenantId, campaignId, { status: "done", waitReason: "" }))) {
      const current = await prisma.campaign.findFirst({ where: { id: campaignId, tenantId }, select: { status: true } });
      return current?.status ?? "gone";
    }
    return "done";
  }
  if (campaign.batchSize != null && sentTotal - campaign.batchStartAt >= campaign.batchSize) {
    return (await pause(tenantId, campaignId, "batch_done")) ? "paused" : (campaign.status ?? "gone");
  }
  return "sending";
}

/**
 * Revive following-source campaigns that were incorrectly marked done after the queue drained.
 * Sync calls this when it inserts contacts so the existing waiting_for_clients kick picks them up.
 */
export async function reopenDoneFollowingCampaigns(tenantId: string): Promise<number> {
  const rows = await prisma.campaign.findMany({
    where: { tenantId, status: "done" },
    select: { id: true, audience: true },
  });
  const ids = rows.filter((r) => {
    const audience = parseAudience(r.audience);
    return audience != null && followsSource(audience);
  }).map((r) => r.id);
  if (!ids.length) return 0;
  const res = await prisma.campaign.updateMany({
    where: { tenantId, id: { in: ids }, status: "done" },
    data: { status: "scheduled", waitReason: "waiting_for_clients" },
  });
  return res.count;
}

/**
 * Campaigns to run because this source has new people. That includes a campaign waiting
 * on a reminder: without this, new people would get the opener only when it is due.
 */
export async function campaignsForNewClients(tenantId: string, sourceId: string): Promise<{ id: string }[]> {
  await reopenDoneFollowingCampaigns(tenantId);
  const rows = await prisma.campaign.findMany({
    where: { tenantId, status: "scheduled", waitReason: { in: ["waiting_for_clients", "waiting_follow_up"] } },
    select: { id: true, audience: true },
  });
  return rows.flatMap((r) => {
    const audience = parseAudience(r.audience);
    const follows = audience?.kind === "clients" && (audience.sourceId === "all" || audience.sourceId === sourceId);
    return follows ? [{ id: r.id }] : [];
  });
}

/** Campaigns a wake would run now. A quiet-hours or follow-up wait stays off until that wait is over. */
export async function dueCampaigns(now = new Date()): Promise<{ id: string; tenantId: string }[]> {
  const rows = await prisma.campaign.findMany({
    where: { status: { in: ["scheduled", "sending"] }, scheduledAt: { lte: now } },
    select: {
      id: true,
      tenantId: true,
      waitReason: true,
      sendWindow: true,
      followUps: true,
      tenant: { select: { timezone: true } },
    },
    take: DUE_CAMPAIGNS_PER_TICK,
  });
  const due: { id: string; tenantId: string }[] = [];
  for (const row of rows) {
    let followUp: { stillWaiting: boolean; reminderDue: boolean } | null = null;
    if (row.waitReason === "waiting_follow_up") {
      const steps = parseFollowUps(row.followUps);
      followUp = {
        stillWaiting: await followUpsWaiting(row.id, row.tenantId, steps),
        reminderDue: await remindersDue(row.id, row.tenantId, steps, now),
      };
    }
    if (
      !includeInCampaignTick(
        { waitReason: row.waitReason, sendWindow: row.sendWindow, timezone: row.tenant.timezone || "Asia/Jerusalem" },
        now,
        followUp,
      )
    ) {
      continue;
    }
    due.push({ id: row.id, tenantId: row.tenantId });
  }
  return due;
}

/** The oldest last message among these people: a reminder, or the opener for anyone without one. */
async function oldestLastMessage(where: Record<string, unknown>): Promise<Date | null> {
  const [opener, reminder] = await Promise.all([
    prisma.campaignSend.findFirst({
      where: { ...where, reminderSentAt: null, sentAt: { not: null } },
      orderBy: { sentAt: "asc" },
      select: { sentAt: true },
    }),
    prisma.campaignSend.findFirst({
      where: { ...where, reminderSentAt: { not: null } },
      orderBy: { reminderSentAt: "asc" },
      select: { reminderSentAt: true },
    }),
  ]);
  const times = [opener?.sentAt, reminder?.reminderSentAt].filter((d): d is Date => d != null);
  return times.length ? new Date(Math.min(...times.map((d) => d.getTime()))) : null;
}

export type CampaignWakeReason = "quiet_hours" | "daily_ceiling" | "waiting_follow_up" | "not_due" | "continue";

/** When to wake this campaign again. `waiting_for_clients` has no wake; the hourly sync starts it. */
export async function nextCampaignWake(
  tenantId: string,
  campaignId: string,
  reason: CampaignWakeReason,
  now = new Date(),
): Promise<string | null> {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, tenantId },
    select: {
      status: true,
      scheduledAt: true,
      sendWindow: true,
      followUps: true,
      tenant: { select: { timezone: true } },
    },
  });
  if (!campaign || (campaign.status !== "scheduled" && campaign.status !== "sending")) return null;
  const tz = campaign.tenant.timezone || "Asia/Jerusalem";
  const window = campaignSendWindow(campaign.sendWindow);
  const pass = (from: Date, dailyCeiling = false) =>
    nextCampaignPass(from, { status: campaign.status, scheduledAt: campaign.scheduledAt, tz, window, dailyCeiling });

  let at: Date | null = null;
  if (reason === "waiting_follow_up") {
    if ((await threadsMissing(campaignId, tenantId)) || (await unknownNeedsTask(campaignId, tenantId))) {
      at = pass(now);
    }
    const steps = parseFollowUps(campaign.followUps);
    const stages = sendSteps(steps).length + (escalateStepOf(steps) ? 1 : 0);
    const lastMessages: (Date | null)[] = [];
    for (let reminders = 0; reminders < stages; reminders++) {
      lastMessages.push(await oldestLastMessage(silentWhere(campaignId, tenantId, steps, reminders)));
    }
    const silenceAt = earliestSilenceAt(steps, lastMessages);
    if (silenceAt) {
      const inside = inSendWindow(silenceAt, tz, window) ? silenceAt : pass(silenceAt);
      if (inside && (!at || inside < at)) at = inside;
    }
  } else {
    at = pass(now, reason === "daily_ceiling");
  }
  if (at && at.getTime() <= now.getTime()) at = pass(new Date(now.getTime() + 1), reason === "daily_ceiling");
  if (!at || at.getTime() <= now.getTime()) return null;
  return at.toISOString();
}
