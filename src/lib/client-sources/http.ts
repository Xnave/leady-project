import { z } from "zod";
import { baseConfigSchema, startedAtStepSchema, withStartedAtAliases } from "./config";
import { deriveStartedAt, parseClientDate, type StartedAtStep } from "./dates";
import {
  ConnectorAuthError,
  type BaseSourceConfig,
  type ClientConnector,
  type ClientFieldDef,
  type ClientRecord,
} from "./types";

/**
 * Generic HTTP CRM. GET a JSON client list with Bearer auth. Used by the mock
 * CRM drip server and any simple CRM that speaks the same contract.
 */

const L = (he: string, en: string) => ({ he, en });

const credentialsSchema = z.object({
  baseUrl: z.string().url(),
  token: z.string().min(1),
});
export type HttpCredentials = z.infer<typeof credentialsSchema>;

const HTTP_STARTED_AT: StartedAtStep[] = [
  { field: "signed_at", offsetMonths: 0, confidence: "high" },
  { field: "opened_at", offsetMonths: 0, confidence: "medium" },
];

const configSchema = withStartedAtAliases(
  baseConfigSchema.extend({
    pageSize: z.number().int().min(1).max(500).default(100),
    /** Path under baseUrl. Leading slash optional. */
    path: z.string().min(1).default("/clients"),
    startedAt: z.array(startedAtStepSchema).min(1).default(HTTP_STARTED_AT),
  }),
);
export type HttpConfig = z.infer<typeof configSchema> & BaseSourceConfig;

export const HTTP_FIELDS: ClientFieldDef[] = [
  { key: "signed_at", label: L("נחתם", "Signed"), type: "date", agentVisible: false, listColumn: true },
  { key: "opened_at", label: L("נפתח", "Opened"), type: "date", agentVisible: false },
  { key: "archived", label: L("בארכיון", "Archived"), type: "flag", agentVisible: false, listColumn: true },
  { key: "phone", label: L("טלפון", "Phone"), type: "text", agentVisible: false, phoneKey: true },
];

type HttpSession = { baseUrl: string; token: string; fetchImpl: typeof fetch };

const clientRecordSchema = z.object({
  externalId: z.string().min(1),
  phone: z.string().default(""),
  name: z.string().default(""),
  fields: z.record(z.unknown()).default({}),
  raw: z.record(z.unknown()).optional(),
  updatedAt: z.union([z.string(), z.null()]).optional(),
});

const pageSchema = z.object({
  clients: z.array(z.unknown()),
  nextCursor: z.string().nullable().optional(),
});

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base}${p}`;
}

export function mapHttpClient(raw: unknown): ClientRecord | null {
  const parsed = clientRecordSchema.safeParse(raw);
  if (!parsed.success) return null;
  const row = parsed.data;
  let updatedAt: Date | null = null;
  if (row.updatedAt != null && row.updatedAt !== "") {
    const ms = Date.parse(row.updatedAt);
    updatedAt = !Number.isNaN(ms) ? new Date(ms) : parseClientDate(row.updatedAt);
  }
  return {
    externalId: row.externalId,
    phone: row.phone,
    name: row.name,
    fields: row.fields,
    raw: row.raw ?? (typeof raw === "object" && raw && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined),
    updatedAt,
  };
}

export function createHttpConnector(opts: { fetchImpl?: typeof fetch } = {}): ClientConnector<HttpCredentials, HttpSession, HttpConfig> {
  return {
    kind: "http",
    label: L("HTTP (JSON)", "HTTP (JSON)"),
    credentialsSchema,
    credentialFields: [
      { key: "baseUrl", label: L("כתובת בסיס", "Base URL"), secret: false },
      { key: "token", label: L("טוקן", "Token"), secret: true },
    ],
    parseConfig: (raw) => configSchema.parse(raw ?? {}) as HttpConfig,
    sessionTtlSeconds: 300,
    fieldCatalog: HTTP_FIELDS,
    archivedField: "archived",
    builtIn: { name: ["name"], phone: ["phone"] },

    // Fields may sit in `fields` or next to the name. What the CRM sent wins over what is stored.
    clientRow({ fields, raw = {} }) {
      const { externalId: _id, phone: _phone, name: _name, updatedAt: _updated, raw: _raw, fields: nested, ...top } = raw;
      return { ...top, ...fields, ...(nested && typeof nested === "object" && !Array.isArray(nested) ? nested : {}) };
    },

    async authenticate(credentials) {
      const parsed = credentialsSchema.safeParse(credentials);
      if (!parsed.success) throw new ConnectorAuthError("missing_credentials");
      return {
        baseUrl: parsed.data.baseUrl.replace(/\/+$/, ""),
        token: parsed.data.token,
        fetchImpl: opts.fetchImpl ?? fetch,
      };
    },

    async fetchClients(session, config, { cursor, updatedSince, syncSince }) {
      const url = new URL(joinUrl(session.baseUrl, config.path));
      if (cursor) url.searchParams.set("cursor", cursor);
      if (updatedSince) url.searchParams.set("updatedSince", updatedSince.toISOString());
      if (syncSince) url.searchParams.set("syncSince", syncSince.toISOString());
      url.searchParams.set("limit", String(config.pageSize));

      const res = await session.fetchImpl(url, {
        headers: { Authorization: `Bearer ${session.token}`, Accept: "application/json" },
      });
      if (res.status === 401 || res.status === 403) throw new ConnectorAuthError(`http: ${res.status}`);
      if (!res.ok) throw new Error(`http: ${res.status}`);

      const body = pageSchema.parse(await res.json());
      const clients = body.clients.map(mapHttpClient).filter((c): c is ClientRecord => c !== null);
      return { clients, nextCursor: body.nextCursor ?? null };
    },

    derive(record, config) {
      return { startedAt: deriveStartedAt(record.fields, config.startedAt), fields: {} };
    },
  };
}

export const httpConnector = createHttpConnector();
