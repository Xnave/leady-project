import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { formatPhoneDisplay } from "@/lib/leads";
import { CSV_KIND, csvFieldCatalog, parseCsvConfig } from "./csv";
import { describeConflict, type ClientConflict, type RemovedClient } from "./csv-store";
import { asObject } from "./owner-changes";
import { sourceFields } from "./registry";
import type { ClientFieldDef, Localized } from "./types";

/**
 * The clients of one source: its table, filters and counts. A count and the table it
 * opens share one `where`, so the number always matches the list.
 */

export const CLIENT_STATUSES = [
  "synced",
  "new",
  "updated",
  "skipped",
  "no_phone",
  "invalid_phone",
  "shared_phone",
  "contacted",
  "removed",
] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];
export const CLIENTS_PAGE = 25;
const MAX_REVIEWS = 100;

export type ClientFilters = {
  q: string;
  status: ClientStatus | "";
  /** CSV version that added them. 0 = any. */
  version: number;
  field: string;
  value: string;
  page: number;
};

type Query = Record<string, string | string[] | undefined>;

export function parseClientFilters(query: Query): ClientFilters {
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string).trim().slice(0, 100) : "");
  const whole = (key: string) => {
    const n = Number(text(key));
    return Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : 0;
  };
  const status = text("status");
  return {
    q: text("q"),
    status: (CLIENT_STATUSES as readonly string[]).includes(status) ? (status as ClientStatus) : "",
    version: whole("version"),
    field: text("field"),
    value: text("value"),
    page: whole("page") || 1,
  };
}

export function clientsQuery(filters: ClientFilters, over: Partial<ClientFilters> = {}): string {
  const next = { ...filters, page: 1, ...over };
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(next)) {
    if (value && !(key === "page" && value === 1)) out.set(key, String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : "";
}

/** What the table needs to know about the source. */
export type TableSource = {
  id: string;
  kind: string;
  config: unknown;
  /** Start of the last sync. Null before the first one. */
  syncStartedAt: Date | null;
  /** Number of the active CSV version. */
  activeVersion: number | null;
};

/** Mapped fields shown as columns. Phone and name have their own. */
export function tableFields(source: Pick<TableSource, "kind" | "config">): ClientFieldDef[] {
  const fields = sourceFields(source).filter((f) => !f.phoneKey && f.key !== "phone" && f.key !== "name");
  return source.kind === CSV_KIND ? fields : fields.filter((f) => f.listColumn || f.agentVisible);
}

const NEVER: Prisma.ContactWhereInput = { id: { in: [] } };

function statusWhere(source: TableSource, status: ClientStatus, sharedPhones: string[]): Prisma.ContactWhereInput {
  const since = source.syncStartedAt;
  const version = source.kind === CSV_KIND ? source.activeVersion : null;
  const isNew: Prisma.ContactWhereInput = version != null ? { addedVersion: version } : since ? { createdAt: { gte: since } } : NEVER;
  switch (status) {
    case "synced":
      return since ? { syncedAt: { gte: since } } : NEVER;
    case "new":
      return isNew;
    case "updated":
      return since ? { syncedAt: { gte: since }, NOT: isNew } : NEVER;
    case "skipped":
      return since ? { seenAt: { gte: since }, syncedAt: { lt: since }, NOT: isNew } : NEVER;
    case "no_phone":
      return { phoneStatus: "missing" };
    case "invalid_phone":
      return { phoneStatus: "invalid" };
    case "shared_phone":
      return { phone: { in: sharedPhones } };
    case "contacted":
      return { OR: [{ leadId: { not: null } }, { campaignSends: { some: { sentAt: { not: null } } } }] };
    case "removed":
      return {};
  }
}

export function clientsWhere(
  tenantId: string,
  source: TableSource,
  filters: Pick<ClientFilters, "q" | "status" | "version" | "field" | "value">,
  sharedPhones: string[] = [],
): Prisma.ContactWhereInput {
  const and: Prisma.ContactWhereInput[] = [];
  if (filters.status) and.push(statusWhere(source, filters.status, sharedPhones));
  if (filters.version && source.kind === CSV_KIND) and.push({ addedVersion: filters.version });
  if (filters.q) {
    // Stored with a country code, typed as 050...
    const digits = filters.q.replace(/\D/g, "").replace(/^0+/, "");
    and.push({ OR: [{ name: { contains: filters.q, mode: "insensitive" } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] });
  }
  const field = filters.value ? tableFields(source).find((f) => f.key === filters.field) : undefined;
  if (field) {
    const contains: Prisma.ContactWhereInput = { mapped: { path: [field.key], string_contains: filters.value, mode: "insensitive" } };
    const n = Number(filters.value);
    and.push(field.type === "number" && Number.isFinite(n) ? { OR: [contains, { mapped: { path: [field.key], equals: n } }] } : contains);
  }
  return { tenantId, sourceId: source.id, removedAt: filters.status === "removed" ? { not: null } : null, ...(and.length ? { AND: and } : {}) };
}

/** Phones that more than one client of this source has. */
async function loadSharedPhones(tenantId: string, sourceId: string): Promise<string[]> {
  const groups = await prisma.contact.groupBy({
    by: ["phone"],
    where: { tenantId, sourceId, removedAt: null, phone: { not: "" } },
    having: { phone: { _count: { gt: 1 } } },
  });
  return groups.map((g) => g.phone);
}

export type ClientCounts = Record<ClientStatus | "all", number>;

const NO_FILTERS = { q: "", version: 0, field: "", value: "" };

export async function countClients(tenantId: string, source: TableSource): Promise<ClientCounts> {
  const shared = await loadSharedPhones(tenantId, source.id);
  const statuses = ["" as const, ...CLIENT_STATUSES];
  const counts = await Promise.all(
    statuses.map((status) => prisma.contact.count({ where: clientsWhere(tenantId, source, { ...NO_FILTERS, status }, shared) })),
  );
  return Object.fromEntries(statuses.map((s, i) => [s || "all", counts[i]])) as ClientCounts;
}

export type ClientRow = {
  id: string;
  name: string;
  phone: string;
  phoneStatus: string;
  /** Field key → text. Flags are "true" or "". */
  values: Record<string, string>;
  /** Keys the owner changed by hand. */
  edited: string[];
  addedVersion: number | null;
  leadId: string | null;
  contacted: boolean;
  removed: boolean;
};

const ON = new Set(["1", "true", "yes"]);

function show(value: unknown, field: ClientFieldDef): string {
  if (value == null || typeof value === "object") return "";
  const text = String(value);
  return field.type === "flag" ? (ON.has(text.toLowerCase()) ? "true" : "") : text;
}

export async function listClients(
  tenantId: string,
  source: TableSource,
  filters: ClientFilters,
): Promise<{ rows: ClientRow[]; total: number; page: number }> {
  const shared = filters.status === "shared_phone" ? await loadSharedPhones(tenantId, source.id) : [];
  const where = clientsWhere(tenantId, source, filters, shared);
  const total = await prisma.contact.count({ where });
  const page = Math.min(filters.page, Math.max(1, Math.ceil(total / CLIENTS_PAGE)));
  const rows = await prisma.contact.findMany({
    where,
    // People who share a phone sit next to each other.
    orderBy: filters.status === "shared_phone" ? [{ phone: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * CLIENTS_PAGE,
    take: CLIENTS_PAGE,
    select: {
      id: true,
      name: true,
      phone: true,
      phoneStatus: true,
      mapped: true,
      edits: true,
      addedVersion: true,
      leadId: true,
      removedAt: true,
      campaignSends: { where: { sentAt: { not: null } }, take: 1, select: { id: true } },
    },
  });
  const fields = tableFields(source);
  return {
    total,
    page,
    rows: rows.map((r) => {
      const mapped = asObject(r.mapped);
      return {
        id: r.id,
        name: r.name,
        phone: r.phone ? formatPhoneDisplay(r.phone) : "",
        phoneStatus: r.phoneStatus,
        values: Object.fromEntries(fields.map((f) => [f.key, show(mapped[f.key], f)])),
        edited: Object.keys(asObject(r.edits)),
        addedVersion: r.addedVersion,
        leadId: r.leadId,
        contacted: Boolean(r.leadId || r.campaignSends.length),
        removed: Boolean(r.removedAt),
      };
    }),
  };
}

export type PendingReview = { conflicts: ClientConflict[]; removed: RemovedClient[]; total: number };

/** What syncs left for the owner to decide, oldest first. */
export async function listReviews(tenantId: string, source: TableSource): Promise<PendingReview> {
  const where = { tenantId, sourceId: source.id, needsReview: true };
  const [total, rows] = await Promise.all([
    prisma.contact.count({ where }),
    prisma.contact.findMany({
      where,
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: MAX_REVIEWS,
      select: { externalId: true, name: true, phone: true, mapped: true, contentHash: true, review: true, removedAt: true },
    }),
  ]);
  const labels = fieldLabels(source);
  const out: PendingReview = { conflicts: [], removed: [], total };
  for (const r of rows) {
    if (r.removedAt) out.removed.push({ externalId: r.externalId, name: r.name, phone: formatPhoneDisplay(r.phone) });
    else out.conflicts.push(describeConflict(r.externalId, r, asObject(asObject(r.review).fields), labels));
  }
  return out;
}

const BUILT_IN: [string, Localized][] = [
  ["name", { he: "שם", en: "Name" }],
  ["phone", { he: "טלפון", en: "Phone" }],
];

export function fieldLabels(source: Pick<TableSource, "kind" | "config">): Map<string, Localized> {
  const fields = source.kind === CSV_KIND ? csvFieldCatalog(parseCsvConfig(source.config)) : sourceFields(source);
  return new Map([...BUILT_IN, ...fields.map((f): [string, Localized] => [f.key, f.label])]);
}

export async function loadTableSource(tenantId: string, sourceId: string): Promise<TableSource | null> {
  const row = await prisma.clientSource.findFirst({
    where: { id: sourceId, tenantId },
    select: { id: true, kind: true, config: true, syncStartedAt: true },
  });
  if (!row) return null;
  const active = await prisma.clientSourceVersion.findFirst({
    where: { tenantId, sourceId, status: "active" },
    orderBy: { number: "desc" },
    select: { number: true },
  });
  return { ...row, activeVersion: active?.number ?? null };
}
