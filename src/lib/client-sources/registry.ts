import { isProductionRuntime } from "@/lib/dev-auth-bypass";
import { CSV_KIND, csvConnector, csvFieldCatalog, parseCsvConfig } from "./csv";
import { crmColumns, matchedCatalog } from "./crm-columns";
import { createFakeConnector } from "./fake";
import { httpConnector } from "./http";
import { smartNpvConnector } from "./smartnpv";
import type { AnyClientConnector, ClientFieldDef } from "./types";

/**
 * Every CRM we can pull clients from. Adding one = a connector file plus a
 * line here; the sync worker, tables and screens stay as they are.
 */
const CONNECTORS: AnyClientConnector[] = [smartNpvConnector, httpConnector, csvConnector];

/** Local/preview only: a fixed in-memory client list for trying the screens. */
const fakeConnector = createFakeConnector();

export function listConnectors(): AnyClientConnector[] {
  return isProductionRuntime() ? CONNECTORS : [...CONNECTORS, fakeConnector];
}

export function getConnector(kind: string): AnyClientConnector | null {
  return listConnectors().find((c) => c.kind === kind) ?? null;
}

/** Fields a source always has. A CRM has a fixed list; a CSV source has the columns its owner mapped. */
export function sourceFields(source: { kind: string; config: unknown }): ClientFieldDef[] {
  if (source.kind !== CSV_KIND) return getConnector(source.kind)?.fieldCatalog ?? [];
  try {
    return csvFieldCatalog(parseCsvConfig(source.config));
  } catch {
    return [];
  }
}

/** `sourceFields` plus the CRM fields matched on the source page, with the owner's names. */
export function ownerFields(source: { kind: string; config: unknown }): ClientFieldDef[] {
  const connector = source.kind === CSV_KIND ? null : getConnector(source.kind);
  if (!connector) return sourceFields(source);
  return matchedCatalog(connector.fieldCatalog, crmColumns(connector.fieldCatalog, source.config));
}
