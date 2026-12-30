import { createHash } from "node:crypto";
import { z } from "zod";
import { baseConfigSchema } from "./config";
import { isScientificNumber } from "./csv-parse";
import { deriveStartedAt } from "./dates";
import { normalizeClientPhone } from "./phone";
import {
  ConnectorAuthError,
  type BaseSourceConfig,
  type ClientConnector,
  type ClientFieldDef,
  type ClientRecord,
} from "./types";

/**
 * A CSV file as a client source. The upload stores the file's rows in chunks;
 * this connector reads one chunk per page, so the normal sync job does the rest.
 */

export const CSV_KIND = "csv";
export const CSV_CHUNK_ROWS = 200;

const L = (he: string, en: string) => ({ he, en });

/** Fields every CSV source knows. Anything else is a custom field with its own name. */
export const CSV_STANDARD_FIELDS: ClientFieldDef[] = [
  { key: "phone", label: L("טלפון", "Phone"), type: "text", agentVisible: false, phoneKey: true },
  { key: "name", label: L("שם", "Name"), type: "text", agentVisible: false },
  { key: "email", label: L("אימייל", "Email"), type: "text", agentVisible: true },
  { key: "company", label: L("חברה", "Company"), type: "text", agentVisible: true, listColumn: true },
  { key: "city", label: L("עיר", "City"), type: "text", agentVisible: true, listColumn: true },
  { key: "notes", label: L("הערות", "Notes"), type: "text", agentVisible: true },
  { key: "client_since", label: L("לקוח מתאריך", "Client since"), type: "date", agentVisible: false, listColumn: true },
];
const STANDARD_KEYS = new Set(CSV_STANDARD_FIELDS.map((f) => f.key));

/** Custom keys come from the field name, so the same name always gives the same template tag. */
export function customFieldKey(label: string): string {
  const name = label.replace(/\s+/g, " ").trim().toLowerCase();
  return `c_${createHash("sha256").update(name).digest("hex").slice(0, 12)}`;
}

const columnSchema = z.object({
  /** Header in the file. */
  column: z.string().min(1).max(100),
  key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  /** Name of a custom field. Standard fields use their own labels. */
  label: z.string().trim().max(80).default(""),
});
export type CsvColumn = z.infer<typeof columnSchema>;

const configSchema = baseConfigSchema
  .extend({
    columns: z.array(columnSchema).max(100),
    /** Field that says two rows are the same person. Fixed once the source exists. */
    identity: z.string().min(1).default("phone"),
  })
  .superRefine((c, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["columns"], message });
    const keys = c.columns.map((x) => x.key);
    if (!keys.includes("phone")) issue("phone_required");
    if (!keys.includes("name")) issue("name_required");
    if (new Set(keys).size !== keys.length) issue("duplicate_field");
    if (new Set(c.columns.map((x) => x.column)).size !== c.columns.length) issue("duplicate_column");
    if (!keys.includes(c.identity)) issue("identity_not_mapped");
    if (c.columns.some((x) => !STANDARD_KEYS.has(x.key) && (!x.label || x.key !== customFieldKey(x.label)))) issue("bad_custom_field");
  });
export type CsvConfig = z.infer<typeof configSchema> & BaseSourceConfig;

export function parseCsvConfig(raw: unknown): CsvConfig {
  return configSchema.parse(raw ?? {}) as CsvConfig;
}

/**
 * What the screen sends, with keys filled in. The browser names a custom field but cannot
 * make its key, so it sends `key: "custom"` plus the name, and the identity as `column:<header>`.
 */
export function resolveColumns(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const input = raw as { columns?: unknown; identity?: unknown };
  if (!Array.isArray(input.columns)) return raw;
  const columns = input.columns.map((c: unknown) => {
    const col = c as { key?: unknown; label?: unknown } | null;
    if (!col || col.key !== "custom" || typeof col.label !== "string" || !col.label.trim()) return c;
    return { ...col, label: col.label.trim(), key: customFieldKey(col.label) };
  });
  if (typeof input.identity !== "string" || !input.identity.startsWith("column:")) return { ...input, columns };
  const header = input.identity.slice("column:".length);
  const match = (columns as { column?: unknown; key?: unknown }[]).find((c) => c?.column === header);
  return { ...input, columns, identity: typeof match?.key === "string" ? match.key : "unmapped" };
}

/** The fields this source really has: mapped standard fields, then custom ones. */
export function csvFieldCatalog(config: Pick<CsvConfig, "columns">): ClientFieldDef[] {
  const keys = new Set(config.columns.map((c) => c.key));
  return [
    ...CSV_STANDARD_FIELDS.filter((f) => keys.has(f.key)),
    ...config.columns
      .filter((c) => !STANDARD_KEYS.has(c.key))
      .map((c): ClientFieldDef => ({ key: c.key, label: L(c.label, c.label), type: "text", agentVisible: true })),
  ];
}

const ALIASES: Record<string, string[]> = {
  phone: ["phone", "phone number", "mobile", "mobile phone", "cell", "cellphone", "tel", "telephone", "whatsapp", "טלפון", "טלפון נייד", "מספר טלפון", "נייד", "סלולרי", "פלאפון", "וואטסאפ"],
  name: ["name", "full name", "client name", "customer name", "contact name", "שם", "שם מלא", "שם לקוח", "שם הלקוח", "לקוח"],
  email: ["email", "e-mail", "mail", "email address", "אימייל", "דוא\"ל", "דואל", "מייל", "כתובת מייל"],
  company: ["company", "company name", "business", "organization", "חברה", "שם חברה", "שם החברה", "עסק", "שם העסק"],
  city: ["city", "town", "עיר", "ישוב", "יישוב", "עיר מגורים"],
  notes: ["notes", "note", "comments", "remarks", "הערות", "הערה"],
  client_since: ["client since", "customer since", "start date", "join date", "signed at", "לקוח מתאריך", "תאריך הצטרפות", "תאריך התחלה", "תאריך חתימה"],
};

const headerKey = (h: string) => h.replace(/[_\s]+/g, " ").replace(/[״”“]/g, '"').trim().toLowerCase();

/** First guess at the mapping. Unknown columns are left out; the owner decides what else to use. */
export function suggestColumns(headers: string[]): CsvColumn[] {
  const out: CsvColumn[] = [];
  for (const [key, names] of Object.entries(ALIASES)) {
    // Alias order is preference order: "טלפון" wins over "נייד" when a file has both.
    const column = names.map((n) => headers.find((h) => headerKey(h) === n)).find((h) => h && !out.some((c) => c.column === h));
    if (column) out.push({ column, key, label: "" });
  }
  return out;
}

/** One file row by header, the form chunks store. */
export type CsvRow = Record<string, string>;

export type CsvRowProblem = "missing_phone" | "invalid_phone" | "missing_identity" | "duplicate";

function identityOf(row: CsvRow, config: CsvConfig, phone: string): string {
  if (config.identity === "phone") return phone;
  const column = config.columns.find((c) => c.key === config.identity)?.column ?? "";
  return (row[column] ?? "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 200);
}

/** One row as the sync wants it, or why it cannot be used. Every stored client has a usable phone. */
export function readCsvRow(row: CsvRow, config: CsvConfig): { record: ClientRecord } | { problem: Exclude<CsvRowProblem, "duplicate"> } {
  const fields: Record<string, unknown> = {};
  let phoneCell = "";
  let name = "";
  for (const c of config.columns) {
    const value = (row[c.column] ?? "").trim();
    if (c.key === "phone") phoneCell = value;
    else if (c.key === "name") name = value;
    // Blank cells are left out, so a saved value is not erased.
    else if (value) fields[c.key] = value;
  }
  const phone = isScientificNumber(phoneCell)
    ? { phone: "", status: "invalid" as const }
    : normalizeClientPhone(phoneCell, config.defaultCountryCode);
  if (phone.status !== "ok") return { problem: phone.status === "missing" ? "missing_phone" : "invalid_phone" };
  const externalId = identityOf(row, config, phone.phone);
  if (!externalId) return { problem: "missing_identity" };
  return { record: { externalId, phone: `+${phone.phone}`, name, fields, updatedAt: null } };
}

export type CsvPlan = {
  /** Usable rows, one per person, in file order. */
  rows: CsvRow[];
  records: ClientRecord[];
  problems: Record<CsvRowProblem, number>;
  /** First few unusable rows with their line in the data (1 = first row under the header). */
  examples: { row: number; problem: CsvRowProblem }[];
};

const MAX_EXAMPLES = 20;

/** Check the whole file at once, so a repeat is caught wherever it sits. The first row of a person wins. */
export function planCsvRows(headers: string[], rows: string[][], config: CsvConfig): CsvPlan {
  const plan: CsvPlan = {
    rows: [],
    records: [],
    problems: { missing_phone: 0, invalid_phone: 0, missing_identity: 0, duplicate: 0 },
    examples: [],
  };
  const seen = new Set<string>();
  rows.forEach((cells, i) => {
    const row: CsvRow = Object.fromEntries(headers.map((h, j) => [h, cells[j] ?? ""]));
    const read = readCsvRow(row, config);
    const problem = "problem" in read ? read.problem : seen.has(read.record.externalId) ? "duplicate" : null;
    if (problem || "problem" in read) {
      const p = problem ?? "duplicate";
      plan.problems[p] += 1;
      if (plan.examples.length < MAX_EXAMPLES) plan.examples.push({ row: i + 1, problem: p });
      return;
    }
    seen.add(read.record.externalId);
    plan.rows.push(row);
    plan.records.push(read.record);
  });
  return plan;
}

/** Mapped columns the new file does not have. Saving would silently stop updating those fields. */
export function missingColumns(headers: string[], config: Pick<CsvConfig, "columns">): string[] {
  const have = new Set(headers);
  return config.columns.map((c) => c.column).filter((c) => !have.has(c));
}

/** A CSV source has no secret: its "credentials" are the stored version to read. */
const sessionSchema = z.object({ versionId: z.string().min(1) });
export type CsvSession = z.infer<typeof sessionSchema>;

export type LoadCsvChunk = (versionId: string, index: number) => Promise<{ rows: CsvRow[]; hasMore: boolean } | null>;

const loadStoredChunk: LoadCsvChunk = async (versionId, index) => {
  const { loadCsvChunk } = await import("./csv-store");
  return loadCsvChunk(versionId, index);
};

export function createCsvConnector(load: LoadCsvChunk = loadStoredChunk): ClientConnector<CsvSession, CsvSession, CsvConfig> {
  return {
    kind: CSV_KIND,
    label: L("קובץ CSV", "CSV file"),
    credentialsSchema: sessionSchema,
    credentialFields: [],
    parseConfig: parseCsvConfig,
    sessionTtlSeconds: 0,
    fieldCatalog: CSV_STANDARD_FIELDS,

    async authenticate(credentials) {
      const parsed = sessionSchema.safeParse(credentials);
      if (!parsed.success) throw new ConnectorAuthError("no_file");
      return parsed.data;
    },

    async fetchClients(session, config, { cursor }) {
      // The cursor names its version, so a run that started on one file cannot continue on another.
      const [cursorVersion, at] = cursor ? cursor.split(":") : [session.versionId, "0"];
      if (cursorVersion !== session.versionId) throw new Error("csv: a newer file replaced this one");
      const index = Number(at);
      const chunk = await load(session.versionId, index);
      if (!chunk) throw new Error("csv: file rows are missing, upload the file again");
      const clients = chunk.rows.flatMap((row) => {
        const read = readCsvRow(row, config);
        return "record" in read ? [read.record] : [];
      });
      return { clients, nextCursor: chunk.hasMore ? `${session.versionId}:${index + 1}` : null };
    },

    derive(record) {
      return {
        startedAt: deriveStartedAt(record.fields, [{ field: "client_since", offsetMonths: 0, confidence: "high" }]),
        fields: {},
      };
    },
  };
}

export const csvConnector = createCsvConnector();
