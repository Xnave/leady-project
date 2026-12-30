import type { Prisma } from "@prisma/client";
import { sourceFields } from "@/lib/client-sources/registry";
import type { ClientFieldDef } from "@/lib/client-sources/types";
import { prisma } from "@/lib/db";
import { formatPhoneDisplay, leadDisplayName } from "@/lib/leads";
import { borrowerFirstName } from "./rules";

/** Someone the editor can show the message for. `mapped` holds only what a template variable can use. */
export type SamplePerson = { id: string; name: string; phone: string; mapped: Record<string, unknown> };

const TAKE = 5;

/** Fields of this source that a template variable can use. */
export function templateFields(source: { kind: string; config: unknown }): ClientFieldDef[] {
  return sourceFields(source).filter((f) => f.type === "text" && f.agentVisible && !f.phoneKey);
}

/** The rest of the client's record stays on the server. */
function usableValues(source: { kind: string; config: unknown }, name: string, mapped: unknown): Record<string, unknown> {
  const all = (mapped ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const { key } of templateFields(source)) if (key in all) out[key] = all[key];
  out.checklist = { borrowers: [{ slot: "1", fullName: borrowerFirstName(mapped, name) }] };
  return out;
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

/** People with a usable phone, per source. */
export async function contactCounts(tenantId: string): Promise<Map<string, number>> {
  const rows = await prisma.contact.groupBy({ by: ["sourceId"], where: { tenantId, ...inAudience }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.sourceId, r._count._all]));
}
