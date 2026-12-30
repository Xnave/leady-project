import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { changedKeys, crmColumns, describeFields, moveEdits, rematch, resolveCrmColumns, storedRow, type CrmColumn, type CrmField } from "./crm-columns";
import { CSV_KIND } from "./csv";
import { campaignsUsingFields, updateMapping, type MappingFailure, type mappingSchema } from "./mapping";
import { asObject } from "./owner-changes";
import { getConnector } from "./registry";
import { readFirstPage } from "./store";
import { syncRunning } from "./sync";
import type { AnyClientConnector } from "./types";

/** Matching a CRM's fields on the source page: what there is to choose from, and saving the choice. */

const BATCH = 500;
/** Enough clients to say which fields are really used, without reading a huge source on every visit. */
const LOOK_AT = 2_000;

export type CrmFieldList = { fields: CrmField[]; clients: number };

/** Fields of the stored clients and, when `live`, of the first page the CRM returns now. */
export async function listCrmFields(
  tenantId: string,
  sourceId: string,
  live: boolean,
): Promise<CrmFieldList | { error: "not_found" } | { error: "crm_failed"; detail: string }> {
  const source = await prisma.clientSource.findFirst({ where: { id: sourceId, tenantId }, select: { kind: true, config: true } });
  const connector = source ? getConnector(source.kind) : null;
  if (!source || !connector?.clientRow) return { error: "not_found" };
  const columns = crmColumns(connector.fieldCatalog, source.config);

  const rows = new Map<string, Record<string, unknown>>();
  if (live) {
    const page = await readFirstPage(tenantId, sourceId);
    if ("error" in page) return { error: "crm_failed", detail: page.error };
    for (const c of page.clients) rows.set(c.externalId, connector.clientRow(c));
  }
  let after: string | undefined;
  for (let seen = 0; seen < LOOK_AT; seen += BATCH) {
    const stored = await prisma.contact.findMany({
      where: { tenantId, sourceId, removedAt: null },
      orderBy: { id: "desc" },
      take: BATCH,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: { id: true, externalId: true, mapped: true, raw: true },
    });
    for (const c of stored) if (!rows.has(c.externalId)) rows.set(c.externalId, storedRow(connector, columns, c));
    if (stored.length < BATCH) break;
    after = stored[stored.length - 1].id;
  }
  return { fields: describeFields(connector, [...rows.values()]), clients: rows.size };
}

/** Save which field each column fills, for any kind of source. */
export async function saveMapping(
  tenantId: string,
  sourceId: string,
  columns: z.infer<typeof mappingSchema>["columns"],
): Promise<{ ok: true } | MappingFailure> {
  const source = await prisma.clientSource.findFirst({ where: { id: sourceId, tenantId }, select: { kind: true } });
  if (!source) return { error: "not_found" };
  return source.kind === CSV_KIND ? updateMapping(tenantId, sourceId, columns) : updateCrmMapping(tenantId, sourceId, columns);
}

async function updateCrmMapping(tenantId: string, sourceId: string, picked: z.infer<typeof mappingSchema>["columns"]): Promise<{ ok: true } | MappingFailure> {
  return prisma.$transaction(
    async (tx): Promise<{ ok: true } | MappingFailure> => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "ClientSource" WHERE "id" = ${sourceId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      if (!locked.length) return { error: "not_found" };
      const source = await tx.clientSource.findUniqueOrThrow({ where: { id: sourceId } });
      const connector = getConnector(source.kind);
      if (!connector?.clientRow) return { error: "not_found" };
      if (syncRunning(source)) return { error: "busy" };

      const resolved = resolveCrmColumns(connector, picked);
      if ("problems" in resolved) return { error: "bad_mapping", detail: resolved.problems };
      const before = crmColumns(connector.fieldCatalog, source.config);
      const after = resolved.columns;
      const changed = changedKeys(before, after);
      if (changed.size) {
        const names = await campaignsUsingFields(tx, tenantId, sourceId, changed);
        if (names.length) return { error: "field_in_use", detail: names.slice(0, 5) };
      }
      const config = { ...asObject(source.config), columns: after } as unknown as Prisma.InputJsonValue;
      await tx.clientSource.update({ where: { id: sourceId }, data: { config } });
      await rematchClients(tx, tenantId, sourceId, connector, before, after);
      return { ok: true };
    },
    { timeout: 60_000 },
  );
}

/** Stored clients get the newly matched fields from the CRM row we kept, and lose the ones no longer used. */
async function rematchClients(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sourceId: string,
  connector: AnyClientConnector,
  before: CrmColumn[],
  after: CrmColumn[],
) {
  const catalog = connector.fieldCatalog;
  let last: string | undefined;
  for (;;) {
    const rows = await tx.contact.findMany({
      where: { tenantId, sourceId },
      orderBy: { id: "asc" },
      take: BATCH,
      ...(last ? { cursor: { id: last }, skip: 1 } : {}),
      select: { id: true, mapped: true, raw: true, edits: true, review: true, removedAt: true },
    });
    if (rows.length) {
      const next = rows.map((r) => {
        const edits = moveEdits(asObject(r.edits), before, after, catalog);
        const mapped = rematch(asObject(r.mapped), before, after, catalog, storedRow(connector, before, r), edits);
        const review = asObject(r.review);
        const fields = moveEdits(asObject(review.fields), before, after, catalog);
        const asks = r.removedAt ? review.readd === true : Object.keys(fields).length > 0;
        return { id: r.id, mapped, edits, review: !asks ? {} : r.removedAt ? review : { fields }, needsReview: asks, updatedAt: new Date().toISOString() };
      });
      await tx.$executeRaw`
        UPDATE "Contact" c SET
          "mapped" = n."mapped", "edits" = n."edits", "review" = n."review", "needsReview" = n."needsReview", "updatedAt" = n."updatedAt"
        FROM jsonb_to_recordset(${JSON.stringify(next)}::jsonb) AS n(
          "id" text, "mapped" jsonb, "edits" jsonb, "review" jsonb, "needsReview" boolean, "updatedAt" timestamp(3))
        WHERE c."id" = n."id" AND c."tenantId" = ${tenantId} AND c."sourceId" = ${sourceId}`;
    }
    if (rows.length < BATCH) return;
    last = rows[rows.length - 1].id;
  }
}
