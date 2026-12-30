import { describe, expect, it } from "vitest";
import { changeFor, rowHash, stableJson, type StoredContact } from "./csv-delta";
import { planFile } from "./csv-store";
import type { ContactUpsert } from "./sync";

const row = (over: Partial<ContactUpsert> = {}): ContactUpsert => ({
  externalId: "972501234567",
  phone: "972501234567",
  phoneStatus: "ok",
  name: "Dana",
  mapped: { city: "Haifa" },
  raw: {},
  startedAt: { date: null, source: "", confidence: "" },
  sourceUpdatedAt: null,
  leadId: null,
  skipped: false,
  ...over,
});
const stored = (r: ContactUpsert): StoredContact => ({ phone: r.phone, name: r.name, mapped: r.mapped, contentHash: rowHash(r) });

describe("changeFor", () => {
  it("creates, updates, and leaves the same row alone", () => {
    expect(changeFor(row(), undefined).kind).toBe("created");
    expect(changeFor(row(), stored(row())).kind).toBe("unchanged");
    expect(changeFor(row({ name: "Dana Cohen" }), stored(row())).kind).toBe("updated");
  });

  it("does not erase saved values with blanks", () => {
    const before = stored(row({ mapped: { city: "Haifa", company: "Acme" } }));
    expect(changeFor(row({ name: "", mapped: { city: "Haifa" } }), before).kind).toBe("unchanged");
    const change = changeFor(row({ name: "", mapped: { city: "Tel Aviv" } }), before);
    expect(change).toMatchObject({ kind: "updated", row: { name: "Dana", mapped: { city: "Tel Aviv", company: "Acme" } } });
  });

  it("compares values when no hash was stored yet", () => {
    expect(changeFor(row(), { ...stored(row()), contentHash: "" }).kind).toBe("unchanged");
  });

  it("ignores key order", () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

describe("planFile", () => {
  const db = new Map([
    ["972501234567", stored(row())],
    ["972500000000", stored(row({ phone: "972500000000" }))],
  ]);
  const file = [row({ name: "New name" }), row({ externalId: "972501111111", phone: "972501111111" })];

  it("counts what a file would do, including people it leaves out", () => {
    expect(planFile(file, db, true).delta).toEqual({ created: 1, updated: 1, unchanged: 0, kept: 0, missing: 1 });
  });

  it("keeps stored people as they are when updating is off", () => {
    expect(planFile(file, db, false).delta).toEqual({ created: 1, updated: 0, unchanged: 0, kept: 1, missing: 1 });
  });
});
