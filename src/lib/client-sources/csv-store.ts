import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { prisma } from "@/lib/db";
import { formatPhoneDisplay } from "@/lib/leads";
import {
  CSV_CHUNK_ROWS,
  CSV_KIND,
  csvConnector,
  csvFieldCatalog,
  missingColumns,
  parseCsvConfig,
  planCsvRows,
  resolveColumns,
  suggestColumns,
  type CsvColumn,
  type CsvConfig,
  type CsvPlan,
  type CsvRow,
} from "./csv";
import { changeFor, stableJson, type StoredContact } from "./csv-delta";
import { CsvError, decodeCsv, parseCsv, type CsvErrorCode, type CsvTable } from "./csv-parse";
import { decisionsChangeData, keepOwnerEdits, NO_DECISIONS, valueOf, type Decisions } from "./owner-changes";
import { prepareContacts, syncRunning, type ContactUpsert } from "./sync";
import type { Localized } from "./types";

/**
 * Versions of a CSV source. An upload is checked, stored as chunks with status
 * `applying`, and then read by the normal source sync. The version turns `active`
 * only after its last chunk was synced, so an interrupted sync can simply run again.
 */

const SAMPLE_ROWS = 5;
const READ_BATCH = 5_000;

export type CsvUploadError =
  | CsvErrorCode
  | "bad_mapping"
  | "missing_columns"
  | "identity_locked"
  | "no_usable_rows"
  | "not_found"
  | "busy";

export type CsvUploadFailure = { error: CsvUploadError; detail?: string[] };

export type CsvDelta = {
  created: number;
  updated: number;
  unchanged: number;
  /** Stored people who differ in the file but stay as they are, because updating is off. */
  kept: number;
  /** Stored people who are not in this file. They stay. */
  missing: number;
};

export type CsvPreview = {
  headers: string[];
  sample: string[][];
  rowCount: number;
  columns: CsvColumn[];
  identity: string;
  /** Problems with the mapping so far. No delta until they are fixed. */
  mappingErrors: string[];
  missingColumns: string[];
  problems: CsvPlan["problems"] | null;
  examples: CsvPlan["examples"];
  delta: CsvDelta | null;
  /** Edited here by hand, and the file now says something else. */
  conflicts: ClientConflict[];
  /** Removed here by hand, and still in the file. */
  removed: RemovedClient[];
};

export type ClientConflict = {
  externalId: string;
  name: string;
  phone: string;
  fields: { key: string; label: Localized; mine: string; source: string }[];
};
export type RemovedClient = { externalId: string; name: string; phone: string };

type SourceRow = { id: string; config: unknown; status: string; updatedAt: Date };

async function findSource(tenantId: string, sourceId: string): Promise<SourceRow | null> {
  return prisma.clientSource.findFirst({
    where: { id: sourceId, tenantId, kind: CSV_KIND },
    select: { id: true, config: true, status: true, updatedAt: true },
  });
}

function readTable(bytes: Uint8Array): CsvTable | CsvUploadFailure {
  try {
    return parseCsv(decodeCsv(bytes));
  } catch (err) {
    if (err instanceof CsvError) return { error: err.code };
    throw err;
  }
}

function readConfig(raw: unknown): CsvConfig | { issues: string[] } {
  try {
    return parseCsvConfig(raw);
  } catch (err) {
    if (err instanceof ZodError) return { issues: [...new Set(err.issues.map((i) => i.message))] };
    throw err;
  }
}

function toRows(plan: CsvPlan, config: CsvConfig): ContactUpsert[] {
  const prepared = prepareContacts(csvConnector, config, plan.records, new Date());
  return [...prepared.rows, ...prepared.onlyIfStored];
}

async function loadStored(tenantId: string, sourceId: string): Promise<Map<string, StoredContact>> {
  const out = new Map<string, StoredContact>();
  let after: string | undefined;
  for (;;) {
    const rows = await prisma.contact.findMany({
      where: { tenantId, sourceId },
      orderBy: { id: "asc" },
      take: READ_BATCH,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: { id: true, externalId: true, phone: true, name: true, mapped: true, contentHash: true, edits: true, removedAt: true },
    });
    for (const r of rows) out.set(r.externalId, r);
    if (rows.length < READ_BATCH) return out;
    after = rows[rows.length - 1].id;
  }
}

export type FilePlan = { delta: CsvDelta; conflicts: Map<string, Record<string, unknown>>; removed: string[] };

/** What the file does to each stored person, and what the owner has to answer first. */
export function planFile(rows: ContactUpsert[], stored: Map<string, StoredContact>, updateExisting: boolean): FilePlan {
  const delta: CsvDelta = { created: 0, updated: 0, unchanged: 0, kept: 0, missing: 0 };
  const plan: FilePlan = { delta, conflicts: new Map(), removed: [] };
  const inFile = new Set<string>();
  for (const row of rows) {
    inFile.add(row.externalId);
    const before = stored.get(row.externalId);
    if (before?.removedAt) {
      plan.removed.push(row.externalId);
      continue;
    }
    const owner = before && updateExisting ? keepOwnerEdits(row, before, { blankKeeps: true }) : null;
    if (owner && Object.keys(owner.conflicts).length) plan.conflicts.set(row.externalId, owner.conflicts);
    const { kind } = changeFor(owner?.row ?? row, before);
    if (kind === "updated" && !updateExisting) delta.kept += 1;
    else delta[kind] += 1;
  }
  for (const [id, s] of stored) if (!inFile.has(id) && !s.removedAt) delta.missing += 1;
  return plan;
}

const cell = (v: unknown) => (v == null ? "" : String(v));

export function describeConflict(
  externalId: string,
  stored: StoredContact,
  conflicts: Record<string, unknown>,
  labels: Map<string, Localized>,
): ClientConflict {
  return {
    externalId,
    name: stored.name,
    phone: formatPhoneDisplay(stored.phone),
    fields: Object.entries(conflicts).map(([key, source]) => ({
      key,
      label: labels.get(key) ?? { he: key, en: key },
      mine: key === "phone" ? formatPhoneDisplay(stored.phone) : cell(valueOf(stored, key)),
      source: key === "phone" ? formatPhoneDisplay(cell(source)) : cell(source),
    })),
  };
}

/** Read the file and say what saving it would do. Writes nothing. */
export async function previewCsv(
  tenantId: string,
  input: { bytes: Uint8Array; sourceId?: string; config?: unknown; updateExisting: boolean },
): Promise<CsvPreview | CsvUploadFailure> {
  const source = input.sourceId ? await findSource(tenantId, input.sourceId) : null;
  if (input.sourceId && !source) return { error: "not_found" };
  const table = readTable(input.bytes);
  if ("error" in table) return table;

  const saved = source ? parseCsvConfig(source.config) : null;
  const raw = resolveColumns(input.config ?? saved ?? { columns: suggestColumns(table.headers) }) as { columns?: CsvColumn[]; identity?: string };
  const config = readConfig(raw);
  const base = {
    headers: table.headers,
    sample: table.rows.slice(0, SAMPLE_ROWS),
    rowCount: table.rows.length,
    columns: Array.isArray(raw.columns) ? raw.columns : [],
    identity: raw.identity ?? "phone",
  };
  const none = { problems: null, examples: [], delta: null, conflicts: [], removed: [] };
  if ("issues" in config) return { ...base, mappingErrors: config.issues, missingColumns: [], ...none };
  if (saved && config.identity !== saved.identity) return { error: "identity_locked" };
  const missing = missingColumns(table.headers, config);
  if (missing.length) return { ...base, mappingErrors: [], missingColumns: missing, ...none };

  const plan = planCsvRows(table.headers, table.rows, config);
  const stored = source ? await loadStored(tenantId, source.id) : new Map<string, StoredContact>();
  const rows = toRows(plan, config);
  const byId = new Map(rows.map((r) => [r.externalId, r]));
  const file = planFile(rows, stored, input.updateExisting);
  const labels = new Map(csvFieldCatalog(config).map((f) => [f.key, f.label]));
  return {
    ...base,
    mappingErrors: [],
    missingColumns: [],
    problems: plan.problems,
    examples: plan.examples,
    delta: file.delta,
    conflicts: [...file.conflicts].map(([id, fields]) => describeConflict(id, stored.get(id)!, fields, labels)),
    removed: file.removed.map((id) => {
      const row = byId.get(id)!;
      return { externalId: id, name: row.name || stored.get(id)!.name, phone: formatPhoneDisplay(row.phone) };
    }),
  };
}

export type ApplyCsvInput = {
  bytes: Uint8Array;
  fileName: string;
  sourceId?: string;
  label?: string;
  config: unknown;
  updateExisting: boolean;
  /** Answers to the preview's conflicts and removed clients. Anything unanswered waits on the source page. */
  decisions?: Decisions;
  createdBy: string;
};

/**
 * Store the file as the source's next version. The caller then requests a sync.
 * `unchanged`: this exact file and mapping are already active, so there is nothing to do.
 */
export async function applyCsv(
  tenantId: string,
  input: ApplyCsvInput,
): Promise<{ sourceId: string; versionId: string; unchanged: boolean } | CsvUploadFailure> {
  const table = readTable(input.bytes);
  if ("error" in table) return table;
  const config = readConfig(resolveColumns(input.config));
  if ("issues" in config) return { error: "bad_mapping", detail: config.issues };
  const missing = missingColumns(table.headers, config);
  if (missing.length) return { error: "missing_columns", detail: missing };
  const plan = planCsvRows(table.headers, table.rows, config);
  if (!plan.rows.length) return { error: "no_usable_rows" };

  const decisions = input.decisions ?? NO_DECISIONS;
  const fileHash = createHash("sha256").update(input.bytes).digest("hex");
  // Only mapped columns are kept: the rest of the file is not needed and may be private.
  const used = config.columns.map((c) => c.column);
  const rows = plan.rows.map((r): CsvRow => Object.fromEntries(used.map((c) => [c, r[c] ?? ""])));

  try {
    return await prisma.$transaction(
      async (tx) => {
        let sourceId = input.sourceId;
        if (sourceId) {
          // Lock the source, so two uploads at once cannot both become the next version.
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "ClientSource"
            WHERE "id" = ${sourceId} AND "tenantId" = ${tenantId} AND "kind" = ${CSV_KIND} FOR UPDATE`;
          if (!locked.length) return { error: "not_found" as const };
          const source = await tx.clientSource.findUniqueOrThrow({ where: { id: sourceId } });
          if (parseCsvConfig(source.config).identity !== config.identity) return { error: "identity_locked" as const };

          const latest = await tx.clientSourceVersion.findFirst({
            where: { tenantId, sourceId, status: { in: ["applying", "synced", "active"] } },
            orderBy: { number: "desc" },
          });
          const sameUpload =
            latest?.fileHash === fileHash &&
            latest.updateExisting === input.updateExisting &&
            stableJson(latest.mapping) === stableJson(config);
          // The same file again: already done, or resume the version that did not finish.
          // Unless the owner now wants something from it, like adding back a client they removed.
          const resume = latest && latest.status !== "active";
          if (resume && sameUpload) {
            await tx.clientSourceVersion.update({ where: { id: latest.id }, data: { decisions: decisions as Prisma.InputJsonValue } });
          }
          if (latest && sameUpload && (resume || !decisionsChangeData(decisions))) return { sourceId, versionId: latest.id, unchanged: latest.status === "active" };
          if (syncRunning(source)) return { error: "busy" as const };

          const open = { tenantId, sourceId, status: { in: ["applying", "synced"] } };
          await tx.clientSourceChunk.deleteMany({ where: { version: open } });
          await tx.clientSourceVersion.updateMany({ where: open, data: { status: "superseded" } });
          await tx.clientSource.update({
            where: { id: sourceId },
            data: {
              config: config as unknown as Prisma.InputJsonValue,
              ...(input.label !== undefined ? { label: input.label.trim().slice(0, 80) } : {}),
            },
          });
        } else {
          const created = await tx.clientSource.create({
            data: {
              tenantId,
              kind: CSV_KIND,
              credentialsEnc: "",
              label: (input.label ?? "").trim().slice(0, 80) || input.fileName.replace(/\.[^.]+$/, "").slice(0, 80),
              config: config as unknown as Prisma.InputJsonValue,
              syncSince: new Date(),
            },
          });
          sourceId = created.id;
        }

        const last = await tx.clientSourceVersion.aggregate({ where: { sourceId }, _max: { number: true } });
        const version = await tx.clientSourceVersion.create({
          data: {
            tenantId,
            sourceId,
            number: (last._max.number ?? 0) + 1,
            fileName: input.fileName.slice(0, 200),
            fileHash,
            mapping: config as unknown as Prisma.InputJsonValue,
            updateExisting: input.updateExisting,
            rowCount: table.rows.length,
            stats: { ...plan.problems },
            decisions: decisions as Prisma.InputJsonValue,
            createdBy: input.createdBy.slice(0, 120),
          },
        });
        const chunks = Array.from({ length: Math.ceil(rows.length / CSV_CHUNK_ROWS) }, (_, index) => ({
          versionId: version.id,
          index,
          rows: rows.slice(index * CSV_CHUNK_ROWS, (index + 1) * CSV_CHUNK_ROWS) as Prisma.InputJsonValue,
        }));
        await tx.clientSourceChunk.createMany({ data: chunks });
        return { sourceId, versionId: version.id, unchanged: false };
      },
      { timeout: 30_000 },
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return { error: "busy" };
    throw err;
  }
}

/** The version a sync should read: the one waiting to be applied, otherwise the active one. */
export async function versionToSync(tenantId: string, sourceId: string) {
  return prisma.clientSourceVersion.findFirst({
    where: { tenantId, sourceId, status: { in: ["applying", "synced", "active"] } },
    orderBy: { number: "desc" },
    select: { id: true, updateExisting: true, number: true, status: true, decisions: true },
  });
}

export async function loadCsvChunk(versionId: string, index: number): Promise<{ rows: CsvRow[]; hasMore: boolean } | null> {
  const chunks = await prisma.clientSourceChunk.findMany({
    where: { versionId, index: { in: [index, index + 1] } },
    orderBy: { index: "asc" },
    select: { index: true, rows: true },
  });
  if (chunks[0]?.index !== index) return null;
  return { rows: chunks[0].rows as CsvRow[], hasMore: chunks.length > 1 };
}

/** The last chunk of this version was written. */
export async function markVersionSynced(tenantId: string, versionId: string): Promise<void> {
  await prisma.clientSourceVersion.updateMany({ where: { id: versionId, tenantId, status: "applying" }, data: { status: "synced" } });
}

/** After a full pass: the synced version becomes the active one, and older rows are dropped. */
export async function activateSyncedVersion(tenantId: string, sourceId: string, counts: Record<string, number>): Promise<boolean> {
  const version = await prisma.clientSourceVersion.findFirst({ where: { tenantId, sourceId, status: "synced" }, orderBy: { number: "desc" } });
  if (!version) return false;
  const older = { tenantId, sourceId, id: { not: version.id }, number: { lt: version.number } };
  await prisma.$transaction([
    prisma.clientSourceVersion.updateMany({ where: { ...older, status: "active" }, data: { status: "superseded" } }),
    prisma.clientSourceVersion.update({
      where: { id: version.id },
      data: {
        status: "active",
        appliedAt: new Date(),
        stats: { ...((version.stats ?? {}) as Record<string, number>), ...counts },
      },
    }),
    prisma.clientSourceChunk.deleteMany({ where: { version: older } }),
  ]);
  return true;
}

export type PublicCsvVersion = {
  id: string;
  number: number;
  fileName: string;
  status: string;
  updateExisting: boolean;
  rowCount: number;
  stats: Record<string, number>;
  createdBy: string;
  createdAt: string;
  appliedAt: string | null;
};

export async function listCsvVersions(tenantId: string, sourceId: string): Promise<PublicCsvVersion[]> {
  const rows = await prisma.clientSourceVersion.findMany({
    where: { tenantId, sourceId },
    orderBy: { number: "desc" },
    take: 50,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    fileName: r.fileName,
    status: r.status,
    updateExisting: r.updateExisting,
    rowCount: r.rowCount,
    stats: (r.stats ?? {}) as Record<string, number>,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    appliedAt: r.appliedAt?.toISOString() ?? null,
  }));
}
