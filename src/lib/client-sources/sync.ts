import { createHash } from "node:crypto";
import { matchedValues } from "./crm-columns";
import { normalizeClientPhone } from "./phone";
import {
  ConnectorAuthError,
  SessionExpiredError,
  type AnyClientConnector,
  type BaseSourceConfig,
  type ClientPage,
  type ClientRecord,
  type StartedAt,
} from "./types";

/**
 * Generic client sync: pages a connector, normalizes phones, derives fields and
 * hands rows to a store. It only writes `Contact` rows (through the store);
 * it has no way to create a Lead, so syncing never touches the pipeline.
 */

export type ContactUpsert = {
  externalId: string;
  phone: string;
  phoneStatus: "ok" | "missing" | "invalid";
  name: string;
  /** Catalog columns, checklist facts, and phone keys. */
  mapped: Record<string, unknown>;
  /** The CRM row, or {} when storeRaw is off. */
  raw: Record<string, unknown>;
  startedAt: StartedAt;
  sourceUpdatedAt: Date | null;
  /**
   * Lead with the same phone, if any. Kept by a later sync while the phone is
   * unchanged; when the phone changes the store replaces it, including with null.
   */
  leadId: string | null;
  /**
   * The client now matches a skip rule (e.g. archived). Only stored clients get
   * here: they keep updating but drop out of audiences. New ones are not stored.
   */
  skipped: boolean;
  /** Set by sources that skip unchanged rows (CSV). */
  contentHash?: string;
  /** CSV version that adds this client. Written only when the row is new. */
  addedVersion?: number;
  /** The owner's edits and open questions, written together with the row. See owner-changes.ts. */
  owner?: {
    edits: Record<string, unknown>;
    review: Record<string, unknown>;
    needsReview: boolean;
    /** Put a removed client back on the list, as new. */
    readd?: boolean;
  };
};

export type SyncStore = {
  /** Upsert on (tenant, source, externalId). Returns how many rows were new. `unchanged` rows were not written. */
  upsertContacts(rows: ContactUpsert[]): Promise<{ created: number; updated: number; unchanged?: number }>;
  /** Lead ids by normalized phone, for this tenant only. */
  leadIdsByPhone(phones: string[]): Promise<Map<string, string>>;
  /** Which of these external ids are already stored for this source. */
  existingExternalIds(externalIds: string[]): Promise<Set<string>>;
  /** Stored phoneStatus by external id (for freeze repair of invalid/missing phones). */
  phoneStatusByExternalId(externalIds: string[]): Promise<Map<string, string>>;
  /** Add matched fields that these stored clients do not have yet. Nothing they have changes. Returns how many were written. */
  fillMissing?(rows: ContactUpsert[]): Promise<number>;
  /** These stored clients were in the source, whether or not this sync writes them. */
  markSeen?(externalIds: string[]): Promise<void>;
};

/** A sync that has been silent this long is treated as dead, so it does not block changes forever. */
const STALE_SYNC_MS = 15 * 60_000;

export function syncRunning(source: { status: string; updatedAt: Date }): boolean {
  return source.status === "syncing" && Date.now() - source.updatedAt.getTime() < STALE_SYNC_MS;
}

export type SyncCounts = {
  fetched: number;
  synced: number;
  created: number;
  updated: number;
  /** Same as stored, so not written. Only sources that compare rows (CSV) count these. */
  unchanged: number;
  skipped: number;
  /** Part of `skipped`: new clients that match a skip rule, so there is no row for them. */
  notStored: number;
  /** New clients that failed the keep rules, so they were not stored. */
  outOfScope: number;
  noPhone: number;
  invalidPhone: number;
  linkedLeads: number;
  pages: number;
};

export function emptyCounts(): SyncCounts {
  return { fetched: 0, synced: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, notStored: 0, outOfScope: 0, noPhone: 0, invalidPhone: 0, linkedLeads: 0, pages: 0 };
}

export function addCounts(a: SyncCounts, b: SyncCounts): SyncCounts {
  const out = emptyCounts();
  // A page saved by an older release may miss a newer counter.
  for (const key of Object.keys(out) as (keyof SyncCounts)[]) out[key] = (a[key] ?? 0) + (b[key] ?? 0);
  return out;
}

function fieldText(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

export function isSkipped(record: ClientRecord, config: BaseSourceConfig): boolean {
  return config.skip.some((rule) => rule.in.includes(fieldText(record.fields[rule.field])));
}

function yearsBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
}

/** True when the client passes every keep rule that is set. No rules = everyone is kept. */
export function isKept(fields: Record<string, unknown>, startedAt: StartedAt, config: BaseSourceConfig, now: Date): boolean {
  const keep = config.keep ?? { fields: [] };
  for (const rule of keep.fields) {
    if (rule.in.length && !rule.in.includes(fieldText(fields[rule.field]))) return false;
  }
  const window = keep.startedYearsAgo;
  if (window && (window.min != null || window.max != null)) {
    if (!startedAt.date) return false;
    const years = yearsBetween(startedAt.date, now);
    if (window.min != null && years < window.min) return false;
    if (window.max != null && years > window.max) return false;
  }
  return true;
}

/**
 * Turn connector records into rows for the store. Pure, so it is easy to test.
 * `onlyIfStored` holds rows that match a skip rule (`skipped: true`) or fail the
 * keep rules: the sync writes them only when the client is already stored, so a
 * stored client is never dropped and keeps updating, and new ones are left out.
 */
export function prepareContacts(
  connector: AnyClientConnector,
  config: BaseSourceConfig,
  records: ClientRecord[],
  now: Date,
): { rows: ContactUpsert[]; onlyIfStored: ContactUpsert[]; counts: SyncCounts } {
  const counts = emptyCounts();
  const rows: ContactUpsert[] = [];
  const onlyIfStored: ContactUpsert[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    counts.fetched += 1;
    if (seen.has(record.externalId)) continue;
    seen.add(record.externalId);
    const phone = normalizeClientPhone(record.phone, config.defaultCountryCode);
    if (phone.status === "missing") counts.noPhone += 1;
    if (phone.status === "invalid") counts.invalidPhone += 1;
    const derived = connector.derive(record, config, now);
    const fields = { ...record.fields, ...derived.fields };
    const mapped = Object.fromEntries(Object.entries({ ...fields, ...matchedValues(connector, config, record) }).filter(([, v]) => v !== undefined));
    const row: ContactUpsert = {
      externalId: record.externalId,
      phone: phone.phone,
      phoneStatus: phone.status,
      name: record.name.slice(0, 200),
      mapped,
      raw: config.storeRaw && record.raw ? record.raw : {},
      startedAt: derived.startedAt,
      sourceUpdatedAt: record.updatedAt,
      leadId: null,
      skipped: isSkipped(record, config),
    };
    (!row.skipped && isKept(fields, derived.startedAt, config, now) ? rows : onlyIfStored).push(row);
  }
  return { rows, onlyIfStored, counts };
}

/**
 * Caches one session per source while a process is warm, and re-authenticates
 * when the connector reports it expired or its TTL has passed.
 */
function credentialsFingerprint(credentials: unknown): string {
  return createHash("sha256").update(JSON.stringify(credentials ?? null)).digest("hex");
}

export class SessionCache {
  private sessions = new Map<string, { session: unknown; expiresAt: number | null; fingerprint: string }>();

  /** A hit counts only for the same credentials, so a newly saved key is used at once. */
  async get(key: string, connector: AnyClientConnector, credentials: unknown, config: BaseSourceConfig, now = Date.now()) {
    const fingerprint = credentialsFingerprint(credentials);
    const hit = this.sessions.get(key);
    if (hit && hit.fingerprint === fingerprint && (hit.expiresAt == null || hit.expiresAt > now)) return hit.session;
    const session = await connector.authenticate(credentials, config);
    const ttl = connector.sessionTtlSeconds;
    this.sessions.set(key, { session, expiresAt: ttl == null ? null : now + ttl * 1000, fingerprint });
    return session;
  }

  drop(key: string) {
    this.sessions.delete(key);
  }
}

export const sharedSessionCache = new SessionCache();

export type SyncPageInput = {
  /** Cache key for the session, usually the source id. */
  key: string;
  connector: AnyClientConnector;
  credentials: unknown;
  config: BaseSourceConfig;
  store: SyncStore;
  cursor: string | null;
  updatedSince: Date | null;
  /** Lower bound for this source. The connector decides how much of it to use. */
  syncSince?: Date | null;
  now: Date;
  sessions?: SessionCache;
  /** Fetch and count, write nothing. */
  dryRun?: boolean;
};

export type SyncPageResult = { counts: SyncCounts; nextCursor: string | null; fieldKeys: string[] };

/** One page from the CRM, logging in again once if the session is no longer good. */
export async function fetchPage(
  input: Pick<SyncPageInput, "key" | "connector" | "credentials" | "config" | "cursor" | "updatedSince" | "syncSince" | "sessions">,
): Promise<ClientPage> {
  const sessions = input.sessions ?? sharedSessionCache;
  const fetchOnce = async () => {
    const session = await sessions.get(input.key, input.connector, input.credentials, input.config);
    return input.connector.fetchClients(session, input.config, {
      cursor: input.cursor,
      updatedSince: input.updatedSince,
      syncSince: input.syncSince ?? null,
    });
  };
  try {
    return await fetchOnce();
  } catch (err) {
    // A rejected key looks like an auth error, not an expiry; both drop the session and retry once.
    if (!(err instanceof SessionExpiredError) && !(err instanceof ConnectorAuthError)) throw err;
    sessions.drop(input.key);
    return fetchOnce();
  }
}

/** One page: fetch, prepare, link leads by phone, upsert. A durable step can wrap exactly this. */
export async function syncPage(input: SyncPageInput): Promise<SyncPageResult> {
  const page = await fetchPage(input);
  const prepared = prepareContacts(input.connector, input.config, page.clients, input.now);
  const { counts } = prepared;
  const rows = prepared.rows;
  counts.pages = 1;
  if (prepared.onlyIfStored.length) {
    // Already stored clients stay and keep updating; only new ones are left out.
    const known = await input.store.existingExternalIds(prepared.onlyIfStored.map((r) => r.externalId));
    for (const row of prepared.onlyIfStored) {
      if (known.has(row.externalId)) rows.push(row);
      else if (row.skipped) {
        counts.skipped += 1;
        counts.notStored += 1;
      }
      else counts.outOfScope += 1;
    }
  }
  if (!input.dryRun && rows.length) await input.store.markSeen?.(rows.map((r) => r.externalId));
  const fieldKeys = [...new Set(page.clients.flatMap((c) => Object.keys(c.fields)))].sort();

  const phones = [...new Set(rows.filter((r) => r.phone).map((r) => r.phone))];
  const leads = phones.length ? await input.store.leadIdsByPhone(phones) : new Map<string, string>();
  for (const row of rows) {
    const leadId = row.phone ? leads.get(row.phone) : undefined;
    if (leadId) {
      row.leadId = leadId;
      counts.linkedLeads += 1;
    }
  }

  let filled = 0;
  if (!input.dryRun && input.config.freezeAfterFirstSync && rows.length) {
    const ids = rows.map((row) => row.externalId);
    const known = await input.store.existingExternalIds(ids);
    const statuses = await input.store.phoneStatusByExternalId(ids);
    // Freeze keeps the first snapshot, but still writes when we can fix a bad/missing phone.
    const fresh = rows.filter(
      (row) => !known.has(row.externalId) || (statuses.get(row.externalId) !== "ok" && row.phoneStatus === "ok"),
    );
    // A field matched after the first sync is missing from the snapshot. A full sync adds it.
    const frozen = rows.filter((row) => !fresh.includes(row));
    filled = input.updatedSince === null && frozen.length ? ((await input.store.fillMissing?.(frozen)) ?? 0) : 0;
    counts.skipped += frozen.length - filled;
    rows.length = 0;
    rows.push(...fresh);
  }
  counts.synced = rows.length + filled;
  counts.updated = filled;
  if (!input.dryRun && rows.length) {
    const written = await input.store.upsertContacts(rows);
    counts.created = written.created;
    counts.updated += written.updated;
    counts.unchanged = written.unchanged ?? 0;
  }
  return { counts, nextCursor: page.nextCursor, fieldKeys };
}

/** Every page in one go: tests, the inline fallback, and the admin test (with maxPages: 1). */
export async function runSync(
  input: Omit<SyncPageInput, "cursor"> & { maxPages?: number },
): Promise<{ counts: SyncCounts; complete: boolean; fieldKeys: string[] }> {
  let counts = emptyCounts();
  let cursor: string | null = null;
  const keys = new Set<string>();
  const maxPages = input.maxPages ?? 10_000;
  for (let i = 0; i < maxPages; i++) {
    const page = await syncPage({ ...input, cursor });
    counts = addCounts(counts, page.counts);
    page.fieldKeys.forEach((k) => keys.add(k));
    cursor = page.nextCursor;
    if (!cursor) return { counts, complete: true, fieldKeys: [...keys].sort() };
  }
  return { counts, complete: false, fieldKeys: [...keys].sort() };
}

/** Error text safe to store and show: secret values are masked, length is capped. */
export function safeErrorMessage(err: unknown, secrets: string[]): string {
  const error = err && typeof err === "object" ? err as { name?: unknown; code?: unknown; message?: unknown } : null;
  const name = typeof error?.name === "string" ? error.name : "";
  const code = typeof error?.code === "string" ? error.code : "";
  const raw = typeof error?.message === "string" ? error.message : String(err);
  if (/Invalid `prisma\.[\w.]+\(\)` invocation:/i.test(raw)) {
    return "Previous sync failed in the database. Click Sync now to retry and write a fresh diagnostic to the server logs.";
  }
  if (name === "PrismaClientValidationError") return "Database rejected the contact sync data (Prisma validation error).";
  if (name.startsWith("PrismaClient") || code.startsWith("P")) {
    return code ? `Database operation failed (${code}).` : "Database operation failed.";
  }

  let message = err instanceof ConnectorAuthError ? `auth: ${err.message}` : err instanceof Error ? err.message : String(err);
  for (const secret of secrets) {
    if (secret && secret.length >= 4) message = message.split(secret).join("***");
  }
  message = message.replace(/api_key=[^&\s]+/gi, "api_key=***");
  return message.slice(0, 500);
}

/** Every string value in a credentials object, for masking. */
export function credentialSecrets(credentials: unknown): string[] {
  if (!credentials || typeof credentials !== "object") return [];
  return Object.values(credentials as Record<string, unknown>).filter((v): v is string => typeof v === "string");
}
