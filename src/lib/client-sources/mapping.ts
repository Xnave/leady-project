import { Prisma } from "@prisma/client";
import { z, ZodError } from "zod";
import { parseAudience, parseParamSpecs } from "@/lib/campaigns/engine";
import { followsSource, parseFollowUps } from "@/lib/campaigns/rules";
import { prisma } from "@/lib/db";
import { CSV_KIND, csvConnector, parseCsvConfig, resolveColumns, type CsvConfig } from "./csv";
import { rowHash } from "./csv-delta";
import { asObject } from "./owner-changes";
import { deriveClient } from "./store";
import { syncRunning } from "./sync";

/** Changing which field a CSV column fills, on a source that already has clients. */

const BATCH = 500;

export const mappingSchema = z.object({
  columns: z.array(z.object({ column: z.string().min(1).max(100), key: z.string().max(60), label: z.string().max(80).default(""), type: z.enum(["text", "date", "number", "flag"]).optional() })).max(100),
});

export type MappingError = "not_found" | "busy" | "bad_mapping" | "column_locked" | "field_in_use";
export type MappingFailure = { error: MappingError; detail?: string[] };

/** Phone and name are needed to message anyone, and the identity field decides who is the same person. */
export function lockedFields(config: Pick<CsvConfig, "identity">): Set<string> {
  return new Set(["phone", "name", config.identity]);
}

/** Old field key → new one, or null when the column is no longer used. Only keys that change. */
export function movedKeys(before: Pick<CsvConfig, "columns">, after: Pick<CsvConfig, "columns">): Map<string, string | null> {
  const next = new Map(after.columns.map((c) => [c.column, c.key]));
  const out = new Map<string, string | null>();
  for (const c of before.columns) {
    const key = next.get(c.column) ?? null;
    if (key !== c.key) out.set(c.key, key);
  }
  return out;
}

/** The same values under their new keys. Two fields may swap, so everything is read before anything is written. */
export function moveValues(values: Record<string, unknown>, moved: Map<string, string | null>): Record<string, unknown> {
  const targets = new Set(moved.values());
  const out: Record<string, unknown> = {};
  // A leftover under a key that now means another column does not survive.
  for (const [key, value] of Object.entries(values)) if (!moved.has(key) && !targets.has(key)) out[key] = value;
  for (const [from, to] of moved) if (to && from in values) out[to] = values[from];
  return out;
}

/** Names of campaigns whose messages use one of these fields. */
export async function campaignsUsingFields(tx: Prisma.TransactionClient, tenantId: string, sourceId: string, keys: Set<string>): Promise<string[]> {
  const rows = await tx.campaign.findMany({
    where: { tenantId, status: { not: "canceled" } },
    select: { name: true, status: true, audience: true, params: true, followUps: true },
  });
  return rows.flatMap((c) => {
    const audience = parseAudience(c.audience);
    if (audience?.kind !== "clients" || (audience.sourceId !== "all" && audience.sourceId !== sourceId)) return [];
    // A finished campaign that follows its source starts again when new people arrive.
    if (c.status === "done" && !followsSource(audience)) return [];
    const specs = [...parseParamSpecs(c.params), ...parseFollowUps(c.followUps).flatMap((s) => s.params ?? [])];
    return specs.some((s) => s.source === "mapped" && keys.has(s.key)) ? [c.name] : [];
  });
}

export async function updateMapping(
  tenantId: string,
  sourceId: string,
  columns: z.infer<typeof mappingSchema>["columns"],
): Promise<{ ok: true } | MappingFailure> {
  return prisma.$transaction(
    async (tx): Promise<{ ok: true } | MappingFailure> => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "ClientSource"
        WHERE "id" = ${sourceId} AND "tenantId" = ${tenantId} AND "kind" = ${CSV_KIND} FOR UPDATE`;
      if (!locked.length) return { error: "not_found" };
      const source = await tx.clientSource.findUniqueOrThrow({ where: { id: sourceId } });
      const open = await tx.clientSourceVersion.count({ where: { tenantId, sourceId, status: { in: ["applying", "synced"] } } });
      if (open || syncRunning(source)) return { error: "busy" };

      const before = parseCsvConfig(source.config);
      const known = new Set(before.columns.map((c) => c.column));
      if (columns.some((c) => !known.has(c.column))) return { error: "bad_mapping" };
      let after: CsvConfig;
      try {
        after = parseCsvConfig(resolveColumns({ ...before, columns }));
      } catch (err) {
        if (err instanceof ZodError) return { error: "bad_mapping", detail: [...new Set(err.issues.map((i) => i.message))] };
        throw err;
      }
      const moved = movedKeys(before, after);
      const fixed = lockedFields(before);
      if ([...moved.keys()].some((k) => fixed.has(k))) return { error: "column_locked" };
      if (moved.size) {
        const names = await campaignsUsingFields(tx, tenantId, sourceId, new Set(moved.keys()));
        if (names.length) return { error: "field_in_use", detail: names.slice(0, 5) };
      }

      const config = after as unknown as Prisma.InputJsonValue;
      await tx.clientSource.update({ where: { id: sourceId }, data: { config } });
      // The active version is compared with the next upload, so it carries the same mapping.
      await tx.clientSourceVersion.updateMany({ where: { tenantId, sourceId, status: "active" }, data: { mapping: config } });
      if (moved.size) await rekeyClients(tx, tenantId, sourceId, after, moved);
      return { ok: true };
    },
    { timeout: 60_000 },
  );
}

async function rekeyClients(tx: Prisma.TransactionClient, tenantId: string, sourceId: string, config: CsvConfig, moved: Map<string, string | null>) {
  let after: string | undefined;
  for (;;) {
    const rows = await tx.contact.findMany({
      where: { tenantId, sourceId },
      orderBy: { id: "asc" },
      take: BATCH,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: { id: true, externalId: true, phone: true, name: true, mapped: true, edits: true, review: true, reviewedHash: true, removedAt: true },
    });
    if (rows.length) {
      const next = rows.map((r) => {
        const mapped = moveValues(asObject(r.mapped), moved);
        const review = asObject(r.review);
        const fields = moveValues(asObject(review.fields), moved);
        const asks = r.removedAt ? review.readd === true : Object.keys(fields).length > 0;
        const { startedAt } = deriveClient(csvConnector, config, { ...r, mapped });
        const values = { phone: r.phone, name: r.name, mapped };
        // Someone the owner already said no to is not asked about again only because a field moved.
        const known = r.reviewedHash && r.reviewedHash === rowHash({ ...values, mapped: asObject(r.mapped) });
        return {
          id: r.id,
          mapped,
          edits: moveValues(asObject(r.edits), moved),
          review: !asks ? {} : r.removedAt ? { ...review, hash: rowHash(values) } : { fields },
          needsReview: asks,
          reviewedHash: known ? rowHash(values) : r.reviewedHash,
          // Read as UTC text. A Date parameter would be shifted to the session's time zone.
          startedAt: startedAt.date?.toISOString() ?? null,
          updatedAt: new Date().toISOString(),
          startedAtSource: startedAt.source,
          startedAtConfidence: startedAt.confidence,
        };
      });
      await tx.$executeRaw`
        UPDATE "Contact" c SET
          "mapped" = n."mapped", "edits" = n."edits", "review" = n."review", "needsReview" = n."needsReview",
          "reviewedHash" = n."reviewedHash", "startedAt" = n."startedAt", "startedAtSource" = n."startedAtSource",
          "startedAtConfidence" = n."startedAtConfidence", "contentHash" = '', "updatedAt" = n."updatedAt"
        FROM jsonb_to_recordset(${JSON.stringify(next)}::jsonb) AS n(
          "id" text, "mapped" jsonb, "edits" jsonb, "review" jsonb, "needsReview" boolean, "reviewedHash" text,
          "startedAt" timestamp(3), "updatedAt" timestamp(3), "startedAtSource" text, "startedAtConfidence" text)
        WHERE c."id" = n."id" AND c."tenantId" = ${tenantId} AND c."sourceId" = ${sourceId}`;
    }
    if (rows.length < BATCH) return;
    after = rows[rows.length - 1].id;
  }
}
