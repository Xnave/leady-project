import { z } from "zod";
import { factsFromClient } from "@/lib/documents/facts";
import { fetchSmartClientList, SmartNpvAuthError } from "@/lib/documents/smart-npv";
import { baseConfigSchema, startedAtStepSchema, withStartedAtAliases } from "./config";
import { deriveStartedAt, parseClientDate, type StartedAtStep } from "./dates";
import { normalizeClientPhone } from "./phone";
import {
  ConnectorAuthError,
  type BaseSourceConfig,
  type ClientConnector,
  type ClientFieldDef,
  type ClientRecord,
} from "./types";

/**
 * Smart NPV (any tenant on it). HTTP lives in `src/lib/documents/smart-npv.ts`,
 * the one module that talks to Smart NPV and only to its official host.
 * Auth is one static api_key per account, stored on the client source.
 * `authenticate` only checks the key is there; a bad key surfaces on the first `clients/list`.
 *
 * Every `clients/list` row is the full client. The mapped payload keeps the
 * catalog, the checklist, and the phone keys. The raw row is stored only when
 * the source's storeRaw setting is on. A stored contact is not rewritten:
 * freezeAfterFirstSync defaults on. Id numbers, birthdays, income and amounts
 * stay out of the catalog.
 */

/** Default ladder from the client-campaigns design. Tenants override it in config. */
export const SMARTNPV_DEFAULT_STARTED_AT: StartedAtStep[] = [
  { field: "last_date_execution", offsetMonths: 0, confidence: "high" },
  // Statuses that mean "deal completed" are tenant-specific; empty = this rung is off.
  { field: "archive_time", offsetMonths: 0, confidence: "medium_high", whenField: "status_id", whenIn: [] },
  { field: "client_contract_date", offsetMonths: 3, confidence: "medium" },
  { field: "last_documentation", offsetMonths: 0, confidence: "medium" },
  { field: "created", offsetMonths: 3, confidence: "low" },
];

const credentialsSchema = z.object({ apiKey: z.string().trim().min(8) });
export type SmartNpvCredentials = z.infer<typeof credentialsSchema>;

const configSchema = withStartedAtAliases(
  baseConfigSchema.extend({
    pageSize: z.number().int().min(10).max(500).default(100),
    /** Pause between pages, to stay polite to the CRM. */
    pageDelayMs: z.number().int().min(0).max(5000).default(300),
    startedAt: z.array(startedAtStepSchema).min(1).default(SMARTNPV_DEFAULT_STARTED_AT),
    freezeAfterFirstSync: z.boolean().default(true),
  }),
);
export type SmartNpvConfig = z.infer<typeof configSchema> & BaseSourceConfig;

type SmartNpvSession = { apiKey: string; fetchImpl: typeof fetch };

const L = (he: string, en: string) => ({ he, en });

export const SMARTNPV_FIELDS: ClientFieldDef[] = [
  { key: "transaction_bank", label: L("בנק", "Bank"), type: "text", agentVisible: true, listColumn: true },
  { key: "status_id", label: L("סטטוס (קוד)", "Status id"), type: "text", agentVisible: false, listColumn: true },
  { key: "status_title", label: L("סטטוס", "Status"), type: "text", agentVisible: false },
  { key: "transaction_type", label: L("סוג עסקה (קוד)", "Transaction type"), type: "text", agentVisible: false },
  { key: "archive", label: L("בארכיון", "Archived"), type: "flag", agentVisible: false, listColumn: true },
  { key: "archive_time", label: L("תאריך ארכוב", "Archived on"), type: "date", agentVisible: false },
  { key: "last_date_execution", label: L("תאריך ביצוע", "Execution date"), type: "date", agentVisible: false },
  { key: "client_contract_date", label: L("תאריך הסכם", "Fee agreement date"), type: "date", agentVisible: false },
  { key: "last_documentation", label: L("מסמך אחרון", "Last document"), type: "date", agentVisible: false },
  { key: "created", label: L("נפתח", "Opened"), type: "date", agentVisible: false },
  { key: "modified", label: L("עודכן", "Modified"), type: "date", agentVisible: false },
  { key: "phone_1", label: L("טלפון", "Phone"), type: "text", agentVisible: false, phoneKey: true },
  { key: "phone_2", label: L("טלפון נוסף", "Other phone"), type: "text", agentVisible: false, phoneKey: true },
  { key: "started_year", label: L("שנה שהפך ללקוח", "Year became a client"), type: "number", agentVisible: true, derived: true },
];

const RAW_KEYS = SMARTNPV_FIELDS.filter((f) => !f.derived).map((f) => f.key);

function text(value: unknown): string {
  if (value == null) return "";
  return typeof value === "string" ? value.trim() : String(value).trim();
}

const PHONE_KEYS = new Set(SMARTNPV_FIELDS.filter((field) => field.phoneKey).map((field) => field.key));

/** Asia/Jerusalem calendar day, as YYYYMMDD. The list filter has no time. */
function jerusalemStamp(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return part("year") * 10000 + part("month") * 100 + part("day");
}

function ddmmyyyy(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("day")}/${part("month")}/${part("year")}`;
}

/** The later of the sync bound and the one-day incremental lookback, as a calendar day. */
function listFrom(syncSince: Date | null, updatedSince: Date | null): Date {
  const floor = syncSince ?? new Date(Date.UTC(2000, 0, 1));
  if (!updatedSince) return floor;
  const lookback = new Date(updatedSince.getTime() - 24 * 3600 * 1000);
  return jerusalemStamp(lookback) > jerusalemStamp(floor) ? lookback : floor;
}

function storedPhone(raw: string): string {
  const phone = normalizeClientPhone(raw, "972");
  return phone.status === "ok" ? phone.phone : "";
}

/** Map one `clients/list` row. Returns null when the row has no uuid. */
export function mapSmartNpvRow(row: Record<string, unknown>): ClientRecord | null {
  const externalId = text(row.uuid);
  if (!externalId) return null;
  const fields: Record<string, unknown> = {};
  for (const key of RAW_KEYS) {
    const value = row[key];
    if (PHONE_KEYS.has(key)) {
      const phone = storedPhone(text(value));
      if (phone) fields[key] = phone;
      continue;
    }
    if (value == null) continue;
    const t = text(value);
    if (t) fields[key] = t;
  }
  fields.checklist = factsFromClient(row);
  const name = `${text(row.firstname_1)} ${text(row.lastname_1)}`.trim();
  const updatedAt = parseClientDate(row.modified) ?? parseClientDate(row.created);
  return { externalId, phone: text(row.phone_1), name, fields, raw: row, updatedAt };
}

export function createSmartNpvConnector(opts: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): ClientConnector<
  SmartNpvCredentials,
  SmartNpvSession,
  SmartNpvConfig
> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return {
    kind: "smartnpv",
    label: L("Smart NPV", "Smart NPV"),
    credentialsSchema,
    credentialFields: [{ key: "apiKey", label: L("מפתח API", "API key"), secret: true }],
    parseConfig: (raw) => configSchema.parse(raw ?? {}) as SmartNpvConfig,
    sessionTtlSeconds: null,
    fieldCatalog: SMARTNPV_FIELDS,
    archivedField: "archive",
    builtIn: { name: ["firstname_1", "lastname_1"], phone: ["phone_1"] },

    // A client stored without its row still has the catalog fields.
    clientRow({ fields, raw }) {
      return { ...Object.fromEntries(RAW_KEYS.filter((key) => key in fields).map((key) => [key, fields[key]])), ...raw };
    },

    async authenticate(credentials) {
      const parsed = credentialsSchema.safeParse(credentials);
      if (!parsed.success) throw new ConnectorAuthError("missing_api_key");
      return { apiKey: parsed.data.apiKey, fetchImpl: opts.fetchImpl ?? fetch };
    },

    async fetchClients(session, config, { cursor, updatedSince, syncSince }) {
      const offset = cursor ? Number(cursor) : 0;
      if (!Number.isFinite(offset) || offset < 0) throw new Error("bad_cursor");
      if (offset > 0 && config.pageDelayMs > 0) await sleep(config.pageDelayMs);
      // The API filters by day. Incremental runs step back one day, and never before syncSince.
      const from = listFrom(syncSince ?? null, updatedSince);
      let page;
      try {
        page = await fetchSmartClientList({
          apiKey: session.apiKey,
          fetchImpl: session.fetchImpl,
          query: {
            rangeType: updatedSince ? 2 : 1,
            from: ddmmyyyy(from),
            until: ddmmyyyy(new Date(Date.now() + 24 * 3600 * 1000)),
            limit: config.pageSize,
            offset,
          },
        });
      } catch (err) {
        if (err instanceof SmartNpvAuthError) throw new ConnectorAuthError(`smartnpv: ${err.message}`);
        throw err;
      }
      const { rows, total } = page;
      const clients = rows.map(mapSmartNpvRow).filter((c): c is ClientRecord => c !== null);
      const seen = offset + rows.length;
      const more = rows.length >= config.pageSize && (total == null || seen < total);
      return { clients, nextCursor: more ? String(seen) : null };
    },

    derive(record, config) {
      const startedAt = deriveStartedAt(record.fields, config.startedAt);
      const fields: Record<string, unknown> = {};
      if (startedAt.date) fields.started_year = startedAt.date.getUTCFullYear();
      return { startedAt, fields };
    },
  };
}

export const smartNpvConnector = createSmartNpvConnector();
