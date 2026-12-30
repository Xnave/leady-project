import { createHash } from "node:crypto";
import type { ContactUpsert } from "./sync";

/**
 * What a CSV row changes on a stored client. Pure, and shared by the preview and
 * the sync, so the numbers the owner approves are the numbers that get written.
 */

/** JSON with sorted keys: Postgres does not keep key order. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Hash of the values as the file has them. The same row uploaded again gives the same hash. */
export function rowHash(row: Pick<ContactUpsert, "phone" | "name" | "mapped">): string {
  return createHash("sha256").update(stableJson([row.phone, row.name, row.mapped])).digest("hex");
}

export type StoredContact = {
  phone: string;
  name: string;
  mapped: unknown;
  contentHash: string;
  edits?: unknown;
  removedAt?: Date | null;
};

export type RowChange =
  | { kind: "created" | "updated"; row: ContactUpsert }
  | { kind: "unchanged" };

/** A blank name or a missing field keeps the stored value; only real changes count as an update. */
export function changeFor(row: ContactUpsert, stored: StoredContact | undefined): RowChange {
  const contentHash = rowHash(row);
  if (!stored) return { kind: "created", row: { ...row, contentHash } };
  if (stored.contentHash === contentHash) return { kind: "unchanged" };
  const before = (stored.mapped && typeof stored.mapped === "object" ? stored.mapped : {}) as Record<string, unknown>;
  const merged = { ...row, name: row.name || stored.name, mapped: { ...before, ...row.mapped } };
  const same = merged.phone === stored.phone && merged.name === stored.name && stableJson(merged.mapped) === stableJson(before);
  return same ? { kind: "unchanged" } : { kind: "updated", row: { ...merged, contentHash } };
}
