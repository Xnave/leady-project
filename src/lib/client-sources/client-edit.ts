import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { isProductionRuntime } from "@/lib/dev-auth-bypass";
import { logError } from "@/lib/logging";
import { CSV_KIND } from "./csv";
import { tableFields } from "./clients-table";
import { asObject, recordEdit, sameValue, valueOf, withValue, type Decisions, type Edits } from "./owner-changes";
import { normalizeClientPhone } from "./phone";
import { getConnector } from "./registry";
import { deriveClient, prismaSyncStore } from "./store";
import { syncRunning } from "./sync";
import type { AnyClientConnector, BaseSourceConfig } from "./types";

/** Changes the owner makes by hand to clients of a source. Every query is scoped by tenantId. */

const MAX_VALUE = 2_000;

export const clientPatchSchema = z.union([
  z.object({ removed: z.boolean() }).strict(),
  z
    .object({
      name: z.string().max(200).optional(),
      phone: z.string().max(40).optional(),
      fields: z.record(z.string().max(60), z.string().max(MAX_VALUE)).optional(),
    })
    .strict(),
]);

export type ClientEditError = "not_found" | "busy" | "changed" | "name_required" | "phone_invalid" | "field_locked";
type Result = { ok: true } | { error: ClientEditError };

type Source = { id: string; kind: string; config: BaseSourceConfig; connector: AnyClientConnector; rawConfig: unknown };

/** Fields the owner may change. What identifies a person stays, or the next sync would add them again. */
export function editableKeys(source: { kind: string; config: unknown }): Set<string> {
  const keys = new Set(["name", "phone", ...tableFields(source).filter((f) => !f.derived && f.type !== "flag").map((f) => f.key)]);
  if (source.kind === CSV_KIND) keys.delete(String((source.config as { identity?: string }).identity ?? "phone"));
  return keys;
}

async function loadSource(tenantId: string, sourceId: string): Promise<Source | { error: "not_found" | "busy" }> {
  const row = await prisma.clientSource.findFirst({
    where: { id: sourceId, tenantId },
    select: { id: true, kind: true, config: true, status: true, updatedAt: true },
  });
  const connector = row ? getConnector(row.kind) : null;
  if (!row || !connector) return { error: "not_found" };
  // A sync reads a client and writes them a moment later, so an edit in between would be lost.
  if (syncRunning(row)) return { error: "busy" };
  return { id: row.id, kind: row.kind, connector, config: connector.parseConfig(row.config), rawConfig: row.config };
}

type Stored = { id: string; externalId: string; name: string; phone: string; phoneStatus: string; mapped: unknown; leadId: string | null };
type Values = { name: string; phone: string; mapped: Record<string, unknown> };

/** Columns that follow from a client's values: lead link, start date and the connector's computed fields. */
async function columnsFor(tenantId: string, source: Source, stored: Stored, next: Values): Promise<Prisma.ContactUncheckedUpdateManyInput> {
  const derived = deriveClient(source.connector, source.config, { ...next, externalId: stored.externalId });
  const phoneChanged = next.phone !== stored.phone;
  const leads = phoneChanged && next.phone ? await prismaSyncStore(tenantId, source.id).leadIdsByPhone([next.phone]) : null;
  return {
    name: next.name.slice(0, 200),
    phone: next.phone,
    mapped: { ...next.mapped, ...derived.fields } as Prisma.InputJsonValue,
    startedAt: derived.startedAt.date,
    startedAtSource: derived.startedAt.source,
    startedAtConfidence: derived.startedAt.confidence,
    // The hash belongs to the values as the file had them.
    contentHash: "",
    ...(phoneChanged ? { phoneStatus: next.phone ? "ok" : "missing", leadId: leads?.get(next.phone) ?? null } : {}),
  };
}

/** Campaign messages still waiting go to the new phone. Someone else may already be queued on it. */
async function moveQueuedSends(tx: Prisma.TransactionClient, tenantId: string, contactId: string, phone: string) {
  const queued = await tx.campaignSend.findMany({ where: { tenantId, contactId, status: "queued" }, select: { id: true, campaignId: true } });
  for (const send of queued) {
    const taken = await tx.campaignSend.count({ where: { tenantId, campaignId: send.campaignId, phone, id: { not: send.id } } });
    if (taken) await tx.campaignSend.deleteMany({ where: { id: send.id, tenantId, status: "queued" } });
    else await tx.campaignSend.updateMany({ where: { id: send.id, tenantId, status: "queued" }, data: { phone } });
  }
}

export async function editClient(
  tenantId: string,
  sourceId: string,
  contactId: string,
  patch: { name?: string; phone?: string; fields?: Record<string, string> },
): Promise<Result> {
  const source = await loadSource(tenantId, sourceId);
  if ("error" in source) return source;
  const stored = await prisma.contact.findFirst({ where: { id: contactId, tenantId, sourceId, removedAt: null } });
  if (!stored) return { error: "not_found" };

  const wanted: Record<string, unknown> = { ...patch.fields };
  if (patch.name !== undefined) wanted.name = patch.name;
  if (patch.phone !== undefined) {
    const phone = normalizeClientPhone(patch.phone, source.config.defaultCountryCode);
    if (phone.status === "invalid" || (phone.status === "missing" && stored.phone)) return { error: "phone_invalid" };
    wanted.phone = phone.phone;
  }

  const allowed = editableKeys({ kind: source.kind, config: source.rawConfig });
  const types = new Map(tableFields({ kind: source.kind, config: source.rawConfig }).map((f) => [f.key, f.type]));
  const pending = { ...asObject(asObject(stored.review).fields) };
  let edits: Edits = asObject(stored.edits);
  let next: Values = { name: stored.name, phone: stored.phone, mapped: asObject(stored.mapped) };
  for (const [key, raw] of Object.entries(wanted)) {
    let value: unknown = typeof raw === "string" ? raw.trim() : raw;
    const before = valueOf(next, key);
    if (sameValue(before, value)) continue;
    if (!allowed.has(key)) return { error: "field_locked" };
    if (key === "name" && !value) return { error: "name_required" };
    if (types.get(key) === "number" && value !== "" && Number.isFinite(Number(value))) value = Number(value);
    // Typing a value also answers an open question about this field.
    if (key in pending) {
      edits = { ...edits, [key]: pending[key] };
      delete pending[key];
    }
    edits = recordEdit(edits, key, before, value);
    next = withValue(next, key, value) as Values;
  }

  const asks = Object.keys(pending).length > 0;
  const data = {
    ...(await columnsFor(tenantId, source, stored, next)),
    edits: edits as Prisma.InputJsonValue,
    review: (asks ? { fields: pending } : {}) as Prisma.InputJsonValue,
    needsReview: asks,
  };
  const saved = await prisma.$transaction(async (tx) => {
    const res = await tx.contact.updateMany({ where: { id: stored.id, tenantId, updatedAt: stored.updatedAt }, data });
    if (res.count && next.phone && next.phone !== stored.phone) await moveQueuedSends(tx, tenantId, stored.id, next.phone);
    return res.count;
  });
  if (!saved) return { error: "changed" };
  if (!stored.phone && next.phone) await wakeCampaigns(tenantId, sourceId);
  return { ok: true };
}

const REMOVED = "removed_client";

/** Take a client off the list. The row stays, so a later sync can ask before adding them back. */
export async function removeClient(tenantId: string, sourceId: string, contactId: string): Promise<Result> {
  const source = await loadSource(tenantId, sourceId);
  if ("error" in source) return source;
  const now = new Date();
  const found = await prisma.$transaction(async (tx) => {
    const res = await tx.contact.updateMany({
      where: { id: contactId, tenantId, sourceId, removedAt: null },
      data: { removedAt: now, needsReview: false, review: {}, reviewedHash: "" },
    });
    if (!res.count) return false;
    const sends = { tenantId, contactId };
    await tx.campaignSend.updateMany({ where: { ...sends, status: "queued" }, data: { status: "skipped", skipReason: REMOVED } });
    // Already got the first message: no reminders and no task for the advisor.
    await tx.campaignSend.updateMany({
      where: { ...sends, status: { in: ["sending", "sent"] }, startedAt: null, escalatedAt: null, reminderClaimedAt: null },
      data: { escalatedAt: now, error: REMOVED },
    });
    return true;
  });
  return found ? { ok: true } : { error: "not_found" };
}

/** Messages that removing this client stopped go back in line, where the campaign is still running. */
async function requeueSends(tx: Prisma.TransactionClient, tenantId: string, contactIds: string[]) {
  await tx.campaignSend.updateMany({
    where: {
      tenantId,
      contactId: { in: contactIds },
      status: "skipped",
      skipReason: REMOVED,
      campaign: { status: { in: ["scheduled", "sending", "paused"] } },
    },
    data: { status: "queued", skipReason: "" },
  });
}

export async function restoreClient(tenantId: string, sourceId: string, contactId: string): Promise<Result> {
  const source = await loadSource(tenantId, sourceId);
  if ("error" in source) return source;
  const found = await prisma.$transaction(async (tx) => {
    const res = await tx.contact.updateMany({
      where: { id: contactId, tenantId, sourceId, removedAt: { not: null } },
      data: { removedAt: null, needsReview: false, review: {}, reviewedHash: "" },
    });
    if (res.count) await requeueSends(tx, tenantId, [contactId]);
    return res.count > 0;
  });
  if (!found) return { error: "not_found" };
  await wakeCampaigns(tenantId, sourceId);
  return { ok: true };
}

/** Answers to what a sync left open. A question with no answer stays. */
export async function answerReviews(
  tenantId: string,
  sourceId: string,
  decisions: Decisions,
): Promise<{ applied: number } | { error: "not_found" | "busy" }> {
  const source = await loadSource(tenantId, sourceId);
  if ("error" in source) return source;
  const ids = [...new Set([...Object.keys(decisions.fields), ...Object.keys(decisions.readd)])];
  const rows = await prisma.contact.findMany({ where: { tenantId, sourceId, needsReview: true, externalId: { in: ids } } });
  let applied = 0;
  let readded = false;
  for (const row of rows) {
    const same = { id: row.id, tenantId, updatedAt: row.updatedAt };
    if (row.removedAt) {
      const answer = decisions.readd[row.externalId];
      if (answer === undefined) continue;
      const hash = asObject(row.review).hash;
      applied += await prisma.$transaction(async (tx) => {
        const res = await tx.contact.updateMany({
          where: same,
          data: answer
            ? { removedAt: null, createdAt: new Date(), needsReview: false, review: {}, reviewedHash: "", edits: {} }
            : { needsReview: false, review: {}, reviewedHash: typeof hash === "string" ? hash : "" },
        });
        if (answer && res.count) await requeueSends(tx, tenantId, [row.id]);
        return res.count;
      });
      readded ||= answer;
      continue;
    }

    const answers = decisions.fields[row.externalId] ?? {};
    const pending = { ...asObject(asObject(row.review).fields) };
    const edits: Edits = { ...asObject(row.edits) };
    let next: Values = { name: row.name, phone: row.phone, mapped: asObject(row.mapped) };
    let answered = false;
    for (const [key, theirs] of Object.entries(pending)) {
      const answer = answers[key];
      if (!answer) continue;
      answered = true;
      delete pending[key];
      if (answer === "mine") edits[key] = theirs;
      else {
        delete edits[key];
        next = withValue(next, key, theirs) as Values;
      }
    }
    if (!answered) continue;
    const asks = Object.keys(pending).length > 0;
    const data = {
      ...(await columnsFor(tenantId, source, row, next)),
      edits: edits as Prisma.InputJsonValue,
      review: (asks ? { fields: pending } : {}) as Prisma.InputJsonValue,
      needsReview: asks,
    };
    applied += await prisma.$transaction(async (tx) => {
      const res = await tx.contact.updateMany({ where: same, data });
      if (res.count && next.phone && next.phone !== row.phone) await moveQueuedSends(tx, tenantId, row.id, next.phone);
      return res.count;
    });
  }
  if (readded) await wakeCampaigns(tenantId, sourceId);
  return { applied };
}

/** Campaigns that follow this source look for new people now. The change is already saved, so a failure is only logged. */
async function wakeCampaigns(tenantId: string, sourceId: string): Promise<void> {
  if (!isProductionRuntime()) return;
  try {
    const [{ campaignsForNewClients }, { campaignRunEvent }, { inngest }] = await Promise.all([
      import("@/lib/campaigns/engine"),
      import("@/lib/campaigns/run-event"),
      import("@/inngest/client"),
    ]);
    const now = new Date();
    const events = (await campaignsForNewClients(tenantId, sourceId)).map((c) => campaignRunEvent(tenantId, c.id, now));
    if (events.length) await inngest.send(events);
  } catch (err) {
    logError("client_sources.campaign_wake_failed", err, { tenantId, sourceId, operation: "client edit" });
  }
}
