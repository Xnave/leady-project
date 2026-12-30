import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { logError } from "@/lib/logging";
import { copiedKeys, savedColumns } from "./crm-columns";
import { CSV_KIND, parseCsvConfig } from "./csv";
import { activateSyncedVersion, markVersionSynced, versionToSync } from "./csv-store";
import { NO_DECISIONS, parseDecisions, type Decisions } from "./owner-changes";
import { ownerSyncStore } from "./owner-store";
import { getConnector } from "./registry";
import {
  addCounts,
  credentialSecrets,
  emptyCounts,
  fetchPage,
  runSync,
  safeErrorMessage,
  syncPage,
  type ContactUpsert,
  type SyncCounts,
  type SyncStore,
} from "./sync";
import type { AnyClientConnector, BaseSourceConfig, ClientRecord } from "./types";

/**
 * Prisma side of client sources. Every query is scoped by tenantId. Credentials
 * are decrypted only here and only to call the connector; nothing returned from
 * this module carries them.
 */

export type SyncMode = "full" | "incremental";

export type SyncStats = SyncCounts & {
  duplicatePhone: number;
  mode: SyncMode;
  complete: boolean;
  /** This sync finished a newly uploaded CSV version. */
  versionActivated?: boolean;
};

/** What screens and API responses may see. No credentials, ever. */
export type ContactPreview = {
  id: string;
  name: string;
  phone: string;
  phoneStatus: string;
};

export type PublicClientSource = {
  id: string;
  tenantId: string;
  kind: string;
  kindLabel: { he: string; en: string };
  label: string;
  config: unknown;
  status: string;
  lastError: string;
  lastSyncAt: string | null;
  lastSyncStats: Partial<SyncStats>;
  contactCount: number;
  /** First synced contacts so the owner can see who is in this source. */
  sampleContacts: ContactPreview[];
  credentialKeys: string[];
  /** Whether credentials are saved; the secret itself is never returned. */
  hasCredentials: boolean;
};

type SourceRow = Prisma.ClientSourceGetPayload<object>;

function publicSource(row: SourceRow, contactCount: number, sampleContacts: ContactPreview[] = []): PublicClientSource {
  const connector = getConnector(row.kind);
  return {
    id: row.id,
    tenantId: row.tenantId,
    kind: row.kind,
    kindLabel: connector?.label ?? { he: row.kind, en: row.kind },
    label: row.label,
    config: row.config,
    status: row.status,
    lastError: safeErrorMessage(new Error(row.lastError), []),
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
    lastSyncStats: (row.lastSyncStats ?? {}) as Partial<SyncStats>,
    contactCount,
    sampleContacts,
    credentialKeys: connector?.credentialFields.map((f) => f.key) ?? [],
    hasCredentials: Boolean(row.credentialsEnc),
  };
}

const SAMPLE_CONTACTS = 8;

export async function getClientSource(tenantId: string, sourceId: string): Promise<PublicClientSource | null> {
  return (await listClientSources(tenantId, sourceId))[0] ?? null;
}

export async function listClientSources(tenantId: string, onlyId?: string): Promise<PublicClientSource[]> {
  const rows = await prisma.clientSource.findMany({
    where: { tenantId, ...(onlyId ? { id: onlyId } : {}) },
    orderBy: { createdAt: "asc" },
  });
  if (!rows.length) return [];
  const sourceIds = rows.map((r) => r.id);
  const [counts, ...samplePages] = await Promise.all([
    prisma.contact.groupBy({
      by: ["sourceId"],
      where: { tenantId, sourceId: { in: sourceIds }, removedAt: null },
      _count: { _all: true },
    }),
    ...sourceIds.map((sourceId) =>
      prisma.contact.findMany({
        where: { tenantId, sourceId, removedAt: null },
        orderBy: { createdAt: "desc" },
        take: SAMPLE_CONTACTS,
        select: { id: true, name: true, phone: true, phoneStatus: true },
      }),
    ),
  ]);
  const bySource = new Map(counts.map((c) => [c.sourceId, c._count._all]));
  const samplesBySource = new Map(
    sourceIds.map((id, i) => [
      id,
      (samplePages[i] ?? []).map((c) => ({ id: c.id, name: c.name, phone: c.phone, phoneStatus: c.phoneStatus })),
    ]),
  );
  return rows.map((r) => publicSource(r, bySource.get(r.id) ?? 0, samplesBySource.get(r.id) ?? []));
}

export async function hasClientSources(tenantId: string): Promise<boolean> {
  return (await prisma.clientSource.count({ where: { tenantId } })) > 0;
}

/**
 * Credentials for the oldest source of this kind (documents / Smart NPV).
 * Callers must never return these to a client. Prefer an explicit sourceId when
 * a tenant has more than one row of the same kind.
 */
export async function loadClientSourceCredentials(tenantId: string, kind: string): Promise<unknown | null> {
  const row = await prisma.clientSource.findFirst({
    where: { tenantId, kind },
    orderBy: { createdAt: "asc" },
    select: { credentialsEnc: true },
  });
  if (!row?.credentialsEnc) return null;
  return JSON.parse(decryptSecret(row.credentialsEnc)) as unknown;
}

/** Check credential presence without decrypting or returning the secret. */
export async function hasClientSourceCredentials(tenantId: string, kind: string): Promise<boolean> {
  return (
    (await prisma.clientSource.count({
      where: { tenantId, kind, credentialsEnc: { not: "" } },
    })) > 0
  );
}

export type SaveSourceInput = {
  /** When set, update this source. When omitted, create a new row (same kind allowed). */
  id?: string;
  kind: string;
  label?: string;
  /** Omit to keep the stored credentials (config-only edit). */
  credentials?: Record<string, unknown>;
  config?: unknown;
};

export type SaveSourceError =
  | "unknown_kind"
  | "bad_credentials"
  | "bad_config"
  | "credentials_required"
  | "not_found"
  /** A CSV source is created by uploading its file. */
  | "file_required"
  | "identity_locked";

function configError(err: unknown): string {
  if (err instanceof ZodError) return err.issues.map((i) => `${i.path.join(".") || "config"}: ${i.message}`).join("; ");
  return err instanceof Error ? err.message : "bad_config";
}

/** CSV files and mappings change only through an upload (`applyCsv`). Here only the name can change. */
async function renameCsvSource(
  tenantId: string,
  input: SaveSourceInput,
): Promise<{ source: PublicClientSource } | { error: SaveSourceError; detail?: string }> {
  if (!input.id) return { error: "file_required" };
  const existing = await prisma.clientSource.findFirst({ where: { id: input.id, tenantId, kind: CSV_KIND } });
  if (!existing) return { error: "not_found" };
  const row = await prisma.clientSource.update({
    where: { id: existing.id },
    data: { label: (input.label ?? existing.label).trim().slice(0, 80) },
  });
  const count = await prisma.contact.count({ where: { tenantId, sourceId: row.id, removedAt: null } });
  return { source: publicSource(row, count) };
}

/** Create a source, or update one by id. Multiple sources of the same kind are allowed. */
export async function saveClientSource(
  tenantId: string,
  input: SaveSourceInput,
): Promise<{ source: PublicClientSource } | { error: SaveSourceError; detail?: string }> {
  const connector = getConnector(input.kind);
  if (!connector) return { error: "unknown_kind" };
  if (connector.kind === CSV_KIND) return renameCsvSource(tenantId, input);

  let config: BaseSourceConfig;
  try {
    config = connector.parseConfig(input.config ?? {});
  } catch (err) {
    return { error: "bad_config", detail: configError(err) };
  }

  let credentialsEnc: string | undefined;
  if (input.credentials) {
    const parsed = connector.credentialsSchema.safeParse(input.credentials);
    if (!parsed.success) return { error: "bad_credentials", detail: parsed.error.issues.map((i) => i.path.join(".")).join(", ") };
    credentialsEnc = encryptSecret(JSON.stringify(parsed.data));
  }

  const existing = input.id
    ? await prisma.clientSource.findFirst({ where: { id: input.id, tenantId } })
    : null;
  if (input.id && !existing) return { error: "not_found" };
  if ((!existing || !existing.credentialsEnc) && credentialsEnc === undefined) return { error: "credentials_required" };

  // The matching is saved only on the source page. The form's copy may be older.
  const { columns: _form, ...settings } = config as BaseSourceConfig & { columns?: unknown };
  const columns = savedColumns(existing?.config);
  const data = {
    label: (input.label ?? existing?.label ?? "").trim().slice(0, 80),
    config: { ...settings, ...(columns ? { columns } : {}) } as unknown as Prisma.InputJsonValue,
    ...(credentialsEnc !== undefined ? { credentialsEnc, status: "idle", lastError: "" } : {}),
  };
  const row = existing
    ? await prisma.clientSource.update({
        where: { id: existing.id },
        data: {
          ...data,
          // Kind is fixed after create so campaigns/contacts stay on the same connector.
        },
      })
    : await prisma.clientSource.create({
        data: { tenantId, kind: input.kind, credentialsEnc: credentialsEnc!, syncSince: new Date(), ...data },
      });
  const count = await prisma.contact.count({ where: { tenantId, sourceId: row.id, removedAt: null } });
  return { source: publicSource(row, count) };
}

/** Drop a source and its contacts. Campaign sends keep their phone rows (contactId set null). */
export async function deleteClientSource(
  tenantId: string,
  sourceId: string,
): Promise<{ ok: true } | { error: "not_found" }> {
  const row = await prisma.clientSource.findFirst({ where: { id: sourceId, tenantId }, select: { id: true } });
  if (!row) return { error: "not_found" };
  await prisma.clientSource.delete({ where: { id: row.id } });
  return { ok: true };
}

type LoadedSource = {
  row: SourceRow;
  connector: AnyClientConnector;
  credentials: unknown;
  config: BaseSourceConfig;
  /** The CSV version this sync reads, with the owner's answers for it. */
  version?: { number: number; decisions: Decisions };
};

async function loadForSync(tenantId: string, sourceId: string): Promise<LoadedSource> {
  const row = await prisma.clientSource.findFirst({ where: { id: sourceId, tenantId } });
  if (!row) throw new Error("source_not_found");
  const connector = getConnector(row.kind);
  if (!connector) throw new Error(`unknown_kind:${row.kind}`);
  if (row.kind === CSV_KIND) {
    const version = await versionToSync(tenantId, sourceId);
    if (!version) throw new Error("file_required");
    // Updating off = leave stored clients as they are; the freeze rule already does exactly that.
    const config = { ...parseCsvConfig(row.config), freezeAfterFirstSync: !version.updateExisting };
    // Once a version is active its answers were used. Reading it again must not repeat them over newer edits.
    const decisions = version.status === "active" ? NO_DECISIONS : parseDecisions(version.decisions);
    return { row, connector, credentials: { versionId: version.id }, config, version: { number: version.number, decisions } };
  }
  if (!row.credentialsEnc) throw new Error("credentials_required");
  const credentials = JSON.parse(decryptSecret(row.credentialsEnc)) as unknown;
  const config = connector.parseConfig(row.config);
  return { row, connector, credentials, config };
}

/** The connector's computed values (such as "client since") from a client's current fields. */
export function deriveClient(
  connector: AnyClientConnector,
  config: BaseSourceConfig,
  client: { externalId: string; phone: string; name: string; mapped: Record<string, unknown> },
) {
  const { externalId, phone, name, mapped } = client;
  return connector.derive({ externalId, phone, name, fields: mapped, updatedAt: null }, config, new Date());
}

const phoneVariants = (phone: string) => [phone, `+${phone}`];

export function prismaSyncStore(tenantId: string, sourceId: string): SyncStore {
  return {
    async leadIdsByPhone(phones) {
      const leads = await prisma.lead.findMany({
        where: { tenantId, externalUserId: { in: phones.flatMap(phoneVariants) } },
        select: { id: true, externalUserId: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
      });
      const out = new Map<string, string>();
      for (const lead of leads) {
        const key = lead.externalUserId.replace(/\D/g, "");
        if (!out.has(key)) out.set(key, lead.id);
      }
      return out;
    },

    async existingExternalIds(externalIds) {
      if (!externalIds.length) return new Set<string>();
      const rows = await prisma.contact.findMany({
        where: { tenantId, sourceId, externalId: { in: externalIds } },
        select: { externalId: true },
      });
      return new Set(rows.map((r) => r.externalId));
    },

    async phoneStatusByExternalId(externalIds) {
      if (!externalIds.length) return new Map<string, string>();
      const rows = await prisma.contact.findMany({
        where: { tenantId, sourceId, externalId: { in: externalIds } },
        select: { externalId: true, phoneStatus: true },
      });
      return new Map(rows.map((r) => [r.externalId, r.phoneStatus]));
    },

    async upsertContacts(rows: ContactUpsert[]) {
      const existing = await prisma.contact.findMany({
        where: { tenantId, sourceId, externalId: { in: rows.map((r) => r.externalId) } },
        select: { externalId: true, phone: true },
      });
      const known = new Set(existing.map((e) => e.externalId));
      const phoneBefore = new Map(existing.map((e) => [e.externalId, e.phone]));
      const syncedAt = new Date();
      try {
        await prisma.$transaction(
          rows.map((r) => {
            const values = {
              phone: r.phone,
              phoneStatus: r.phoneStatus,
              name: r.name,
              raw: r.raw as Prisma.InputJsonValue,
              mapped: r.mapped as Prisma.InputJsonValue,
              startedAt: r.startedAt.date,
              startedAtSource: r.startedAt.source,
              startedAtConfidence: r.startedAt.confidence,
              sourceUpdatedAt: r.sourceUpdatedAt,
              skipped: r.skipped,
              contentHash: r.contentHash ?? "",
              syncedAt,
              ...(r.owner
                ? { edits: r.owner.edits as Prisma.InputJsonValue, review: r.owner.review as Prisma.InputJsonValue, needsReview: r.owner.needsReview }
                : {}),
            };
            const readd = r.owner?.readd ? { removedAt: null, reviewedHash: "", createdAt: syncedAt, addedVersion: r.addedVersion ?? null } : {};
            // Same phone: keep the link unless this page found one. New phone: the link follows it, even to none.
            const phoneChanged = phoneBefore.has(r.externalId) && phoneBefore.get(r.externalId) !== r.phone;
            return prisma.contact.upsert({
              where: { tenantId_sourceId_externalId: { tenantId, sourceId, externalId: r.externalId } },
              create: { tenantId, sourceId, externalId: r.externalId, leadId: r.leadId, addedVersion: r.addedVersion, seenAt: syncedAt, ...values },
              update: { ...values, ...readd, ...(phoneChanged || r.leadId ? { leadId: r.leadId } : {}) },
            });
          }),
        );
      } catch (err) {
        logError("client_sources.contact_upsert_failed", err, {
          tenantId,
          sourceId,
          rowCount: rows.length,
          existingRowCount: known.size,
          missingPhoneCount: rows.filter((r) => r.phoneStatus === "missing").length,
          invalidPhoneCount: rows.filter((r) => r.phoneStatus === "invalid").length,
          operation: "prisma.contact.upsert batch",
        });
        throw err;
      }
      const created = rows.filter((r) => !known.has(r.externalId)).length;
      return { created, updated: rows.length - created };
    },
  };
}

/** Contacts in this source sharing a phone with another contact (counted once per extra row). */
async function duplicatePhones(tenantId: string, sourceId: string): Promise<number> {
  const groups = await prisma.contact.groupBy({
    by: ["phone"],
    where: { tenantId, sourceId, removedAt: null, phone: { not: "" } },
    _count: { _all: true },
    having: { phone: { _count: { gt: 1 } } },
  });
  return groups.reduce((sum, g) => sum + g._count._all - 1, 0);
}

/** Mark a sync as running and pick its starting point. */
export async function beginSourceSync(
  tenantId: string,
  sourceId: string,
  mode: SyncMode,
): Promise<{ updatedSince: string | null }> {
  const row = await prisma.clientSource.findFirst({
    where: { id: sourceId, tenantId },
    select: { lastSyncAt: true, status: true, syncSince: true },
  });
  if (!row) throw new Error("source_not_found");
  const syncSince = row.syncSince ?? new Date();
  await prisma.clientSource.update({
    where: { id: sourceId },
    data: { status: "syncing", lastError: "", syncStartedAt: new Date(), ...(row.syncSince ? {} : { syncSince }) },
  });
  const since = mode === "incremental" && row.lastSyncAt && row.status !== "error" ? row.lastSyncAt : null;
  return { updatedSince: since?.toISOString() ?? null };
}

/** One page of a running sync. Errors are recorded on the source (masked) and rethrown. */
export async function syncSourcePage(
  tenantId: string,
  sourceId: string,
  cursor: string | null,
  updatedSince: string | null,
): Promise<{ counts: SyncCounts; nextCursor: string | null }> {
  const loaded = await loadForSync(tenantId, sourceId);
  const isCsv = loaded.row.kind === CSV_KIND;
  const store = prismaSyncStore(tenantId, sourceId);
  const columns = isCsv ? null : savedColumns(loaded.config);
  try {
    const page = await syncPage({
      key: sourceId,
      connector: loaded.connector,
      credentials: loaded.credentials,
      config: loaded.config,
      store: ownerSyncStore(tenantId, sourceId, store, {
        csv: loaded.version ? { versionNumber: loaded.version.number } : null,
        decisions: loaded.version?.decisions ?? NO_DECISIONS,
        matched: columns ? { keys: columns.map((c) => c.key), copies: copiedKeys(loaded.connector.fieldCatalog, columns) } : undefined,
        derive: (row) => deriveClient(loaded.connector, loaded.config, row),
      }),
      cursor,
      updatedSince: updatedSince ? new Date(updatedSince) : null,
      syncSince: loaded.row.syncSince,
      now: new Date(),
    });
    if (isCsv && !page.nextCursor) await markVersionSynced(tenantId, (loaded.credentials as { versionId: string }).versionId);
    return { counts: page.counts, nextCursor: page.nextCursor };
  } catch (err) {
    const safeMessage = safeErrorMessage(err, credentialSecrets(loaded.credentials));
    logError("client_sources.sync_page_failed", err, {
      tenantId,
      sourceId,
      cursor: cursor ?? "first",
      operation: "sync page",
    });
    await failSourceSync(tenantId, sourceId, safeMessage);
    throw new Error(safeMessage);
  }
}

export async function failSourceSync(tenantId: string, sourceId: string, message: string): Promise<void> {
  await prisma.clientSource.updateMany({ where: { id: sourceId, tenantId }, data: { status: "error", lastError: message } });
}

export async function finishSourceSync(
  tenantId: string,
  sourceId: string,
  counts: SyncCounts,
  mode: SyncMode,
  complete: boolean,
): Promise<SyncStats> {
  const stats: SyncStats = { ...counts, duplicatePhone: await duplicatePhones(tenantId, sourceId), mode, complete };
  if (complete) {
    const { created, updated, unchanged, skipped } = counts;
    if (await activateSyncedVersion(tenantId, sourceId, { created, updated, unchanged, kept: skipped })) stats.versionActivated = true;
  }
  await prisma.clientSource.updateMany({
    where: { id: sourceId, tenantId },
    data: {
      status: complete ? "ok" : "error",
      lastError: complete ? "" : "stopped before the last page",
      lastSyncAt: new Date(),
      lastSyncStats: stats as unknown as Prisma.InputJsonValue,
    },
  });
  console.log(JSON.stringify({ msg: "client_sources.sync", tenantId, sourceId, ...stats }));
  return stats;
}

/** The whole sync in this process: local dev without Inngest, and tests against a real DB. */
export async function runSourceSyncInline(tenantId: string, sourceId: string, mode: SyncMode): Promise<SyncStats> {
  const { updatedSince } = await beginSourceSync(tenantId, sourceId, mode);
  let counts = emptyCounts();
  let cursor: string | null = null;
  const MAX_PAGES = 2_000;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await syncSourcePage(tenantId, sourceId, cursor, updatedSince);
    counts = addCounts(counts, page.counts);
    cursor = page.nextCursor;
    if (!cursor) return finishSourceSync(tenantId, sourceId, counts, mode, true);
  }
  return finishSourceSync(tenantId, sourceId, counts, mode, false);
}

export type TestResult =
  | { ok: true; counts: SyncCounts; fieldKeys: string[]; morePages: boolean }
  | { ok: false; error: string };

/** Connection check: the first page only, nothing written. Field names and counts only, no client data. */
export async function testClientSource(tenantId: string, sourceId: string): Promise<TestResult> {
  let loaded: LoadedSource;
  try {
    loaded = await loadForSync(tenantId, sourceId);
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, []) };
  }
  try {
    const result = await runSync({
      key: `test:${sourceId}`,
      connector: loaded.connector,
      credentials: loaded.credentials,
      config: loaded.config,
      store: prismaSyncStore(tenantId, sourceId),
      updatedSince: null,
      syncSince: loaded.row.syncSince,
      now: new Date(),
      dryRun: true,
      maxPages: 1,
    });
    return { ok: true, counts: result.counts, fieldKeys: result.fieldKeys, morePages: !result.complete };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, credentialSecrets(loaded.credentials)) };
  }
}

/** The first clients the CRM returns, whatever their date. Nothing is written. */
export async function readFirstPage(tenantId: string, sourceId: string): Promise<{ clients: ClientRecord[] } | { error: string }> {
  let loaded: LoadedSource;
  try {
    loaded = await loadForSync(tenantId, sourceId);
  } catch (err) {
    return { error: safeErrorMessage(err, []) };
  }
  const { connector, credentials, config } = loaded;
  try {
    return { clients: (await fetchPage({ key: sourceId, connector, credentials, config, cursor: null, updatedSince: null, syncSince: null })).clients };
  } catch (err) {
    logError("client_sources.read_fields_failed", err, { tenantId, sourceId, operation: "read fields" });
    return { error: safeErrorMessage(err, credentialSecrets(credentials)) };
  }
}
