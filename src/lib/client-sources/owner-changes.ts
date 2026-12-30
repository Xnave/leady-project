import { z } from "zod";
import { rowHash, stableJson } from "./csv-delta";
import type { ContactUpsert } from "./sync";
import type { StartedAt } from "./types";

/**
 * What the owner changed by hand, and how a sync works around it. Pure.
 *
 * Every hand edit remembers what the source said at that moment. A sync asks the
 * owner only when the source has changed that same field since. Until they answer,
 * their value stays. A removed client stays removed until the owner adds them back.
 */

/** Field key → what the source had. `name` and `phone` are the columns, the rest are `mapped` keys. */
export type Edits = Record<string, unknown>;

export type Side = "mine" | "source";

/** What a sync left for the owner. `fields` holds the source's new values, `hash` the removed client's new values. */
export type Review = { fields?: Record<string, unknown>; readd?: true; hash?: string };

/** Answers by external id. */
export const decisionsSchema = z.object({
  fields: z.record(z.string().min(1).max(300), z.record(z.string().min(1).max(60), z.enum(["mine", "source"]))).default({}),
  readd: z.record(z.string().min(1).max(300), z.boolean()).default({}),
});
export type Decisions = z.infer<typeof decisionsSchema>;
export const NO_DECISIONS: Decisions = { fields: {}, readd: {} };

export function parseDecisions(raw: unknown): Decisions {
  const parsed = decisionsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : NO_DECISIONS;
}

/** True when an answer changes what is stored. "Not back on the list" is how a removed client already is. */
export function decisionsChangeData(d: Decisions): boolean {
  return Object.values(d.readd).some(Boolean) || Object.values(d.fields).some((f) => Object.keys(f).length > 0);
}

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const text = (v: unknown) => (v == null ? "" : typeof v === "object" ? stableJson(v) : String(v).trim());
export const sameValue = (a: unknown, b: unknown) => text(a) === text(b);

export type ClientValues = { name: string; phone: string; mapped: unknown };

export function valueOf(client: ClientValues, key: string): unknown {
  if (key === "name") return client.name;
  if (key === "phone") return client.phone;
  return asObject(client.mapped)[key];
}

/** A copy with one field set. An empty value removes a mapped field. */
export function withValue<T extends ClientValues>(client: T, key: string, value: unknown): T {
  if (key === "name" || key === "phone") return { ...client, [key]: text(value) };
  const mapped = { ...asObject(client.mapped) };
  if (text(value)) mapped[key] = value;
  else delete mapped[key];
  return { ...client, mapped };
}

export type OwnerState = { edits: Edits; conflicts: Record<string, unknown> };

/**
 * The source's row with the owner's edits kept, and the fields they have to decide on.
 * `blankKeeps`: an empty cell says nothing (CSV). In a CRM it means the value was cleared.
 */
export function keepOwnerEdits(
  row: ContactUpsert,
  stored: ClientValues & { edits?: unknown },
  opts: { blankKeeps: boolean; answers?: Record<string, Side>; derive?: (row: ContactUpsert) => { startedAt: StartedAt; fields: Record<string, unknown> } },
): { row: ContactUpsert } & OwnerState {
  const edits: Edits = {};
  const conflicts: Record<string, unknown> = {};
  let out = row;
  let kept = false;
  for (const [key, base] of Object.entries(asObject(stored.edits))) {
    const mine = valueOf(stored, key);
    const theirs = valueOf(row, key);
    if (sameValue(mine, theirs)) continue;
    // A phone the source is missing never replaces one the owner typed.
    const silent = !text(theirs) && (opts.blankKeeps || key === "phone");
    const changed = !silent && !sameValue(theirs, base);
    const answer = opts.answers?.[key];
    if (changed && answer === "source") continue;
    edits[key] = changed && answer === "mine" ? (theirs ?? null) : base;
    if (changed && !answer) conflicts[key] = theirs ?? null;
    out = withValue(out, key, mine);
    // The lead found for the source's phone is not this person's lead.
    if (key === "phone") out = { ...out, phoneStatus: "ok", leadId: null };
    kept = true;
  }
  if (kept && opts.derive) {
    const derived = opts.derive(out);
    out = { ...out, startedAt: derived.startedAt, mapped: { ...out.mapped, ...derived.fields } };
  }
  return { row: out, edits, conflicts };
}

/** What a sync does with a client the owner removed. */
export function removedOutcome(
  row: Pick<ContactUpsert, "phone" | "name" | "mapped">,
  stored: { reviewedHash?: string },
  answer: boolean | undefined,
): { kind: "readd" | "keep" | "ask" | "answered"; hash: string } {
  const hash = rowHash(row);
  if (answer === true) return { kind: "readd", hash };
  if (answer === false) return { kind: "keep", hash };
  return { kind: stored.reviewedHash === hash ? "answered" : "ask", hash };
}

/** Record a hand edit: remembers the source's value the first time, and forgets it when the edit is undone. */
export function recordEdit(edits: Edits, key: string, before: unknown, after: unknown): Edits {
  const base = key in edits ? edits[key] : (before ?? null);
  const next = { ...edits };
  if (sameValue(base, after)) delete next[key];
  else next[key] = base;
  return next;
}
