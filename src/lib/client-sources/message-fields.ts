import { prisma } from "@/lib/db";
import { crmColumns } from "./crm-columns";
import { CSV_KIND } from "./csv";
import { parseClientDate } from "./dates";
import { asObject } from "./owner-changes";
import { getConnector, ownerFields } from "./registry";
import type { ClientFieldDef, ClientFieldType } from "./types";

/**
 * Which fields of a source a campaign message can use, and how their values read.
 * The variable list, the preview and the send all go through here, so they agree.
 */

type Source = { kind: string; config: unknown };

/** Every matched field. The name has its own variables, and nobody needs their own phone. */
export function messageFields(source: Source): ClientFieldDef[] {
  const usable = ownerFields(source).filter((f) => f.type !== "flag" && !f.phoneKey && f.key !== "phone" && f.key !== "name");
  if (source.kind === CSV_KIND) return usable;
  const matched = new Set(crmColumns(getConnector(source.kind)?.fieldCatalog ?? [], source.config).map((c) => c.key));
  return usable.filter((f) => matched.has(f.key));
}

/** One value as the message shows it. A date has no time, and a zero date is empty. */
export function messageText(value: unknown, type: ClientFieldType): string {
  if (typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) return "";
  const text = String(value).trim();
  if (type !== "date") return text;
  const date = parseClientDate(text);
  if (!date) return /[1-9]/.test(text) ? text : "";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getUTCDate())}/${two(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
}

/** Turns a client's stored values into the ones a message can use. The checklist is kept for the borrower's name. */
export function valueReader(source: Source): (mapped: unknown) => Record<string, unknown> {
  const fields = messageFields(source);
  return (mapped) => {
    const all = asObject(mapped);
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const text = messageText(all[f.key], f.type);
      if (text) out[f.key] = text;
    }
    if (all.checklist) out.checklist = all.checklist;
    return out;
  };
}

/** `valueReader` for every source of the tenant, by source id. */
export async function messageReader(tenantId: string): Promise<(sourceId: string, mapped: unknown) => Record<string, unknown>> {
  const sources = await prisma.clientSource.findMany({ where: { tenantId }, select: { id: true, kind: true, config: true } });
  const readers = new Map(sources.map((s) => [s.id, valueReader(s)]));
  return (sourceId, mapped) => readers.get(sourceId)?.(mapped) ?? {};
}
