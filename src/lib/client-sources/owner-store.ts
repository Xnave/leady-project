import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { changeFor } from "./csv-delta";
import { withoutKeys } from "./crm-columns";
import { asObject, keepOwnerEdits, removedOutcome, sameValue, type Decisions } from "./owner-changes";
import type { ContactUpsert, SyncStore } from "./sync";
import type { StartedAt } from "./types";

const json = (value: unknown) => value as Prisma.InputJsonValue;

/**
 * The normal store, with the owner's hand edits and removals respected. For a CSV,
 * unchanged clients are also not written, and blanks do not erase.
 */
export function ownerSyncStore(
  tenantId: string,
  sourceId: string,
  base: SyncStore,
  opts: {
    csv: { versionNumber: number } | null;
    /** Answers given before this sync. A question with no answer waits on the source page. */
    decisions: Decisions;
    /** Fields matched on a CRM source: what `fillMissing` may add, and which of them are copies. */
    matched?: { keys: string[]; copies: Set<string> };
    derive: (row: ContactUpsert) => { startedAt: StartedAt; fields: Record<string, unknown> };
  },
): SyncStore {
  const mine = { tenantId, sourceId };
  return {
    ...base,

    /** A removed client is not "stored": the page asks about them instead of updating them. */
    async existingExternalIds(externalIds) {
      if (!externalIds.length) return new Set<string>();
      const rows = await prisma.contact.findMany({
        where: { ...mine, removedAt: null, externalId: { in: externalIds } },
        select: { externalId: true },
      });
      return new Set(rows.map((r) => r.externalId));
    },

    async upsertContacts(rows) {
      const stored = await prisma.contact.findMany({
        where: { ...mine, externalId: { in: rows.map((r) => r.externalId) } },
        select: {
          id: true,
          externalId: true,
          phone: true,
          name: true,
          mapped: true,
          contentHash: true,
          leadId: true,
          edits: true,
          removedAt: true,
          needsReview: true,
          reviewedHash: true,
        },
      });
      const byId = new Map(stored.map((s) => [s.externalId, s]));
      const write: ContactUpsert[] = [];
      const small: Prisma.PrismaPromise<unknown>[] = [];
      const patch = (id: string, data: Prisma.ContactUncheckedUpdateManyInput) =>
        small.push(prisma.contact.updateMany({ where: { id, ...mine }, data }));
      let unchanged = 0;
      let readded = 0;

      for (const row of rows) {
        const before = byId.get(row.externalId);
        if (!before) {
          const created = opts.csv ? changeFor(row, undefined) : null;
          write.push(created?.kind === "created" ? { ...created.row, addedVersion: opts.csv!.versionNumber } : row);
          continue;
        }

        if (before.removedAt) {
          // Matching another field is not news about a removed client, so copies are left out.
          const said = opts.matched ? { ...row, mapped: withoutKeys(row.mapped, opts.matched.copies) } : row;
          const outcome = removedOutcome(said, before, opts.decisions.readd[row.externalId]);
          if (outcome.kind === "readd") {
            readded += 1;
            write.push({
              ...row,
              name: row.name || before.name,
              addedVersion: opts.csv?.versionNumber,
              owner: { edits: {}, review: {}, needsReview: false, readd: true },
            });
          } else if (outcome.kind === "ask") {
            // Stored now, so adding them back later uses what the source says today.
            patch(before.id, {
              name: row.name || before.name,
              phone: row.phone,
              phoneStatus: row.phoneStatus,
              mapped: json(row.mapped),
              raw: json(row.raw),
              startedAt: row.startedAt.date,
              startedAtSource: row.startedAt.source,
              startedAtConfidence: row.startedAt.confidence,
              contentHash: "",
              edits: {},
              needsReview: true,
              review: { readd: true, hash: outcome.hash },
            });
          } else if (outcome.kind === "keep") {
            patch(before.id, { needsReview: false, review: {}, reviewedHash: outcome.hash });
          }
          continue;
        }

        const kept = keepOwnerEdits(row, before, {
          blankKeeps: Boolean(opts.csv),
          answers: opts.decisions.fields[row.externalId],
          derive: opts.derive,
        });
        const asks = Object.keys(kept.conflicts).length > 0;
        const hadEdits = Object.keys(asObject(before.edits)).length > 0;
        const owner = { edits: kept.edits, review: asks ? { fields: kept.conflicts } : {}, needsReview: asks };
        const ownerChanged = hadEdits || asks || before.needsReview;

        if (opts.csv) {
          const change = changeFor(kept.row, before);
          if (change.kind === "unchanged") {
            unchanged += 1;
            // The person may have become a lead since the last file.
            const leadId = kept.row.leadId && before.leadId !== kept.row.leadId ? { leadId: kept.row.leadId } : {};
            if (ownerChanged) patch(before.id, { edits: json(owner.edits), review: json(owner.review), needsReview: asks, ...leadId });
            else if (kept.row.leadId && before.leadId !== kept.row.leadId) patch(before.id, leadId);
            continue;
          }
          write.push(ownerChanged ? { ...change.row, owner } : change.row);
          continue;
        }
        write.push(ownerChanged ? { ...kept.row, owner } : kept.row);
      }

      if (small.length) await prisma.$transaction(small);
      const written = write.length ? await base.upsertContacts(write) : { created: 0, updated: 0 };
      return { created: written.created + readded, updated: written.updated - readded, unchanged };
    },

    async fillMissing(rows) {
      const keys = opts.matched?.keys ?? [];
      if (!keys.length) return 0;
      const stored = await prisma.contact.findMany({
        where: { ...mine, removedAt: null, externalId: { in: rows.map((r) => r.externalId) } },
        select: { id: true, externalId: true, mapped: true, edits: true },
      });
      const byId = new Map(rows.map((r) => [r.externalId, r]));
      const syncedAt = new Date();
      const writes = stored.flatMap((s) => {
        const mapped = asObject(s.mapped);
        const edits = asObject(s.edits);
        const theirs = byId.get(s.externalId)?.mapped ?? {};
        const missing = keys.filter((k) => !(k in edits) && sameValue(mapped[k], "") && !sameValue(theirs[k], ""));
        if (!missing.length) return [];
        const next = { ...mapped, ...Object.fromEntries(missing.map((k) => [k, theirs[k]])) };
        return [prisma.contact.updateMany({ where: { id: s.id, ...mine }, data: { mapped: json(next), syncedAt } })];
      });
      if (writes.length) await prisma.$transaction(writes);
      return writes.length;
    },

    async markSeen(externalIds) {
      await prisma.contact.updateMany({ where: { ...mine, externalId: { in: externalIds } }, data: { seenAt: new Date() } });
    },
  };
}
