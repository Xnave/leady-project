import type { Prisma } from "@prisma/client";
import { messageFields, valueReader } from "@/lib/client-sources/message-fields";
import { prisma } from "@/lib/db";
import { formatPhoneDisplay, leadDisplayName } from "@/lib/leads";
import { borrowerFirstName } from "./rules";

/** Someone the editor can show the message for. `mapped` holds only what a template variable can use. */
export type SamplePerson = { id: string; name: string; phone: string; mapped: Record<string, unknown> };

const TAKE = 5;

/** The rest of the client's record stays on the server. */
function usableValues(source: { kind: string; config: unknown }, name: string, mapped: unknown): Record<string, unknown> {
  return { ...valueReader(source)(mapped), checklist: { borrowers: [{ slot: "1", fullName: borrowerFirstName(mapped, name) }] } };
}

const inAudience = { skipped: false, removedAt: null, phoneStatus: "ok" } as const;

/** A few clients with a usable phone. `query` matches the name or the phone. */
export async function samplePeople(tenantId: string, opts: { sourceId: string; query?: string; take?: number }): Promise<SamplePerson[]> {
  const query = (opts.query ?? "").trim();
  // Stored with a country code: a local number is searched without its leading zero.
  const digits = query.replace(/\D/g, "").replace(/^0/, "");
  const match: Prisma.ContactWhereInput[] = query ? [{ name: { contains: query, mode: "insensitive" } }] : [];
  if (query && digits.length >= 3) match.push({ phone: { contains: digits } });
  const rows = await prisma.contact.findMany({
    where: {
      tenantId,
      ...inAudience,
      ...(opts.sourceId === "all" ? {} : { sourceId: opts.sourceId }),
      ...(match.length ? { OR: match } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? TAKE,
    select: { id: true, name: true, phone: true, mapped: true, source: { select: { kind: true, config: true } } },
  });
  return rows.map((c) => ({ id: c.id, name: c.name, phone: formatPhoneDisplay(c.phone), mapped: usableValues(c.source, c.name, c.mapped) }));
}

/** The first of the leads picked for this campaign. */
export async function sampleLeads(tenantId: string, ids: string[]): Promise<SamplePerson[]> {
  if (!ids.length) return [];
  const rows = await prisma.lead.findMany({
    where: { tenantId, id: { in: ids } },
    take: TAKE,
    select: { id: true, displayName: true, fields: true, externalUserId: true, channel: { select: { provider: true } } },
  });
  return rows.map((l) => ({
    id: l.id,
    name: leadDisplayName(l),
    phone: l.channel.provider === "whatsapp" ? formatPhoneDisplay(l.externalUserId) : "",
    mapped: {},
  }));
}

/** People with a usable phone, and how many of them have a name. Per source. */
export async function contactCounts(tenantId: string): Promise<Map<string, { reachable: number; named: number }>> {
  const count = (named: boolean) =>
    prisma.contact.groupBy({ by: ["sourceId"], where: { tenantId, ...inAudience, ...(named ? { name: { not: "" } } : {}) }, _count: { _all: true } });
  const [all, named] = await Promise.all([count(false), count(true)]);
  const names = new Map(named.map((r) => [r.sourceId, r._count._all]));
  return new Map(all.map((r) => [r.sourceId, { reachable: r._count._all, named: names.get(r.sourceId) ?? 0 }]));
}

/** How many of those people have a value for each field a message can use. */
export async function filledCounts(tenantId: string, source: { id: string; kind: string; config: unknown }): Promise<Map<string, number>> {
  const fields = messageFields(source);
  if (!fields.length) return new Map();
  const keys = fields.map((f) => f.key);
  // A zero date such as 00/00/0000 is sent as empty, so it is not a value.
  const dates = fields.filter((f) => f.type === "date").map((f) => f.key);
  const rows = await prisma.$queryRaw<{ key: string; n: number }[]>`
    SELECT k.key, count(*)::int AS n
    FROM "Contact" c CROSS JOIN unnest(${keys}::text[]) AS k(key)
    WHERE c."tenantId" = ${tenantId} AND c."sourceId" = ${source.id}
      AND c."skipped" = false AND c."removedAt" IS NULL AND c."phoneStatus" = 'ok'
      AND jsonb_typeof(c."mapped" -> k.key) IN ('string', 'number')
      AND (c."mapped" ->> k.key) ~ '[^[:space:]]'
      AND (NOT (k.key = ANY(${dates}::text[])) OR (c."mapped" ->> k.key) ~ '[1-9]')
    GROUP BY k.key`;
  return new Map(rows.map((r) => [r.key, r.n]));
}
