import { z } from "zod";
import { crmColumnSchema, type CrmColumn } from "./config";
import { CSV_STANDARD_FIELDS, customFieldKey } from "./csv";
import { parseClientDate } from "./dates";
import { asObject } from "./owner-changes";
import type { AnyClientConnector, ClientFieldDef, ClientFieldType } from "./types";

/**
 * Which fields of a CRM's response its owner uses, and what each one fills. Pure.
 * The CRM side of what `csv.ts` does for file columns: the same standard fields and
 * the same keys for custom names, so one template variable works across sources.
 */

export type { CrmColumn } from "./config";

/** Name and phone come from the connector. The start date has its own rules in the config. */
export const CRM_STANDARD_FIELDS = CSV_STANDARD_FIELDS.filter((f) => !["phone", "name", "client_since"].includes(f.key));
const STANDARD = new Map(CRM_STANDARD_FIELDS.map((f) => [f.key, f]));

const MAX_COLUMNS = 100;
const MAX_FIELDS = 300;
const MAX_VALUE = 2_000;
const SAMPLES = 3;

type Catalog = ClientFieldDef[];
const own = (catalog: Catalog, key: string) => catalog.find((f) => f.key === key);

/** The saved matching, or null before the first save. */
export function savedColumns(config: unknown): CrmColumn[] | null {
  const parsed = z.array(crmColumnSchema).safeParse(asObject(config).columns);
  return parsed.success ? parsed.data : null;
}

/** The matching in force. Before the first save: the connector's readable text fields, under their own keys. */
export function crmColumns(catalog: Catalog, config: unknown): CrmColumn[] {
  return (
    savedColumns(config) ??
    catalog
      .filter((f) => f.type === "text" && f.agentVisible && !f.phoneKey && !f.derived)
      .map((f) => ({ column: f.key, key: f.key, label: "", type: "text" }))
  );
}

/** Response fields the owner cannot match: they fill the name and phone, or are phones themselves. */
function reserved(connector: AnyClientConnector): Set<string> {
  const { name = [], phone = [] } = connector.builtIn ?? {};
  return new Set([...name, ...phone, ...(connector.fieldCatalog as Catalog).filter((f) => f.phoneKey || f.derived).map((f) => f.key)]);
}

export type PickedColumn = { column: string; key: string; label: string; type?: ClientFieldType };

/** What the screen sends, with real keys. A field the connector knows keeps its own key, whatever name it gets. */
export function resolveCrmColumns(connector: AnyClientConnector, picked: PickedColumn[]): { columns: CrmColumn[] } | { problems: string[] } {
  const catalog = connector.fieldCatalog as Catalog;
  const blocked = reserved(connector);
  const problems = new Set<string>();
  const columns = picked.map((p): CrmColumn => {
    if (blocked.has(p.column)) problems.add("bad_mapping");
    const type = p.type ?? "text";
    if (STANDARD.has(p.key)) return { column: p.column, key: p.key, label: "", type: "text" };
    const label = p.label.replace(/\s+/g, " ").trim();
    if (p.key !== "custom" || !label) problems.add("bad_custom_field");
    const known = own(catalog, p.column);
    if (!known) return { column: p.column, key: customFieldKey(label), label, type };
    // An unchanged name is not stored, so it follows the screen's language.
    const same = label === known.label.he || label === known.label.en;
    return { column: p.column, key: p.column, label: same ? "" : label, type: known.type === "flag" ? "flag" : type };
  });
  if (columns.length > MAX_COLUMNS) problems.add("bad_mapping");
  if (new Set(columns.map((c) => c.key)).size !== columns.length) problems.add("duplicate_field");
  if (new Set(columns.map((c) => c.column)).size !== columns.length) problems.add("bad_mapping");
  return problems.size ? { problems: [...problems] } : { columns };
}

/** The connector's fields with the owner's names, then the other matched fields. */
export function matchedCatalog(catalog: Catalog, columns: CrmColumn[]): ClientFieldDef[] {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const named = (c: CrmColumn, f?: ClientFieldDef) => (c.label ? { he: c.label, en: c.label } : (f?.label ?? { he: c.column, en: c.column }));
  return [
    ...catalog.map((f) => {
      const c = byKey.get(f.key);
      return c ? { ...f, label: named(c, f), type: c.type, listColumn: true } : f;
    }),
    ...columns
      .filter((c) => !own(catalog, c.key))
      .map((c): ClientFieldDef => ({ key: c.key, label: named(c, STANDARD.get(c.key)), type: c.type, agentVisible: true, listColumn: true })),
  ];
}

/** A single value ready to store, or undefined when there is none. Lists and objects are not values. */
export function plainValue(value: unknown, type: ClientFieldType): unknown {
  if (typeof value === "string") return value.trim().slice(0, MAX_VALUE) || undefined;
  if (typeof value === "number" && Number.isFinite(value)) return type === "number" ? value : String(value);
  if (typeof value === "boolean") return type === "flag" ? value : String(value);
  return undefined;
}

/** Values the matching adds to a client. The connector already stores its own fields. */
export function matchedValues(
  connector: AnyClientConnector,
  config: unknown,
  client: { fields: Record<string, unknown>; raw?: Record<string, unknown> },
): Record<string, unknown> {
  const columns = savedColumns(config);
  if (!columns || !connector.clientRow) return {};
  const row = connector.clientRow(client);
  const out: Record<string, unknown> = {};
  for (const c of columns) {
    if (own(connector.fieldCatalog, c.key)) continue;
    // Set even when empty: a source field of the same name must not show up as this one.
    out[c.key] = plainValue(row[c.column], c.type);
  }
  return out;
}

/** Keys that hold a copy made by the matching, not the source's own value. */
export function copiedKeys(catalog: Catalog, columns: CrmColumn[]): Set<string> {
  return new Set(columns.filter((c) => c.key !== c.column && !own(catalog, c.key)).map((c) => c.key));
}

export function withoutKeys(values: Record<string, unknown>, keys: Set<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([key]) => !keys.has(key)));
}

/** A stored client's fields as the CRM sent them, as far as we kept them. */
export function storedRow(connector: AnyClientConnector, columns: CrmColumn[], stored: { mapped: unknown; raw: unknown }): Record<string, unknown> {
  const fields = withoutKeys(asObject(stored.mapped), copiedKeys(connector.fieldCatalog, columns));
  return connector.clientRow?.({ fields, raw: asObject(stored.raw) }) ?? {};
}

/** Hand edits and open questions under their new keys. */
export function moveEdits(edits: Record<string, unknown>, before: CrmColumn[], after: CrmColumn[], catalog: Catalog): Record<string, unknown> {
  const out = withoutKeys(edits, new Set(before.filter((c) => !own(catalog, c.key)).map((c) => c.key)));
  for (const c of after) {
    const was = before.find((b) => b.column === c.column);
    if (was && was.key in edits) out[c.key] = edits[was.key];
  }
  return out;
}

/**
 * A stored client's values after the matching changed. What is stored wins, and `row`
 * fills only what is missing. A field in `edits` with no value was cleared by hand.
 */
export function rematch(
  values: Record<string, unknown>,
  before: CrmColumn[],
  after: CrmColumn[],
  catalog: Catalog,
  row: Record<string, unknown>,
  edits: Record<string, unknown> = {},
): Record<string, unknown> {
  const out = withoutKeys(values, new Set(before.filter((c) => !own(catalog, c.key)).map((c) => c.key)));
  for (const c of after) {
    const was = before.find((b) => b.column === c.column);
    const stored = was ? values[was.key] : own(catalog, c.key) ? values[c.key] : undefined;
    const value = plainValue(stored, c.type) ?? (c.key in edits ? undefined : plainValue(row[c.column], c.type));
    if (value !== undefined) out[c.key] = value;
    else if (!own(catalog, c.key)) delete out[c.key];
  }
  return out;
}

/** Keys whose meaning changes: a campaign that uses one would send something else, or nothing. */
export function changedKeys(before: CrmColumn[], after: CrmColumn[]): Set<string> {
  const next = new Map(after.map((c) => [c.column, c]));
  return new Set(
    before
      .filter((c) => {
        const now = next.get(c.column);
        return now?.key !== c.key || (now.type === "flag" && c.type !== "flag");
      })
      .map((c) => c.key),
  );
}

// ─── What the owner can choose from ─────────────────────────────────────────

const PRIVATE_WORDS = new Set(
  (
    "ssn passport birth birthday birthdate dob age ages income incomes salary wage wages medical health illness disease disability religion " +
    "marital marriage spouse husband wife gender child children childrens citizenship wealth equity debt debts liability liabilities loan loans " +
    "mortgage credit refund refunds repayments asset assets eligibility iban password"
  ).split(" "),
);
const PRIVATE_HEBREW = /ת\.?\s?ז\.?(?=$|\s|_)|תעודת זהות|דרכון|לידה|(?<![א-ת])גיל(?=$|\s|_)|הכנס|שכר|רפוא|בריאות|ילדים|מצב משפחתי|משכנת|(?<![א-ת])חוב(?!ה)|הלווא/;

/** Personal details that rarely belong in a message. Listed apart, and their values are not shown. */
export function isSensitive(column: string): boolean {
  const words = column
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9א-ת]+/)
    .filter(Boolean);
  // "id_1" and "national_id" are a person's number. "status_id" is a code.
  const personId = (words[0] === "id" && words.length > 1) || /^(national|personal|identity)$/.test(words[0] ?? "");
  return personId || words.some((w) => PRIVATE_WORDS.has(w)) || PRIVATE_HEBREW.test(column);
}

export type CrmField = {
  column: string;
  type: ClientFieldType;
  sensitive: boolean;
  /** Clients with a value, out of the ones looked at. */
  filled: number;
  /** A few different values. Empty for a sensitive field. */
  samples: string[];
};

const blank = (value: unknown) => value == null || (typeof value === "string" && (!value.trim() || /^(0000|00[/.]00)/.test(value.trim())));

function typeOf(value: unknown): ClientFieldType {
  if (typeof value === "boolean") return "flag";
  if (typeof value === "number") return "number";
  return parseClientDate(value) ? "date" : "text";
}

/** Every single-value field in these clients, in the order the CRM sends them. */
export function describeFields(connector: AnyClientConnector, rows: Record<string, unknown>[]): CrmField[] {
  const skip = reserved(connector);
  const seen = new Map<string, { filled: number; types: Set<ClientFieldType>; samples: Set<string>; nested: boolean }>();
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      if (skip.has(column) || !column.trim() || column.length > 100) continue;
      let at = seen.get(column);
      if (!at) {
        if (seen.size >= MAX_FIELDS) continue;
        seen.set(column, (at = { filled: 0, types: new Set(), samples: new Set(), nested: false }));
      }
      if (value && typeof value === "object") at.nested = true;
      else if (!blank(value)) {
        at.filled += 1;
        at.types.add(typeOf(value));
        if (at.samples.size < SAMPLES) at.samples.add(String(value).trim().slice(0, 60));
      }
    }
  }
  return [...seen]
    .filter(([, at]) => !at.nested)
    .map(([column, at]) => {
      const sensitive = isSensitive(column);
      const type = own(connector.fieldCatalog, column)?.type ?? (at.types.size === 1 ? [...at.types][0] : "text");
      return { column, type, sensitive, filled: at.filled, samples: sensitive ? [] : [...at.samples] };
    });
}
