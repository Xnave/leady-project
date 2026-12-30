import { describe, expect, it } from "vitest";
import { CLIENT_STATUSES, clientsQuery, clientsWhere, parseClientFilters, tableFields, type TableSource } from "./clients-table";
import { editableKeys } from "./client-edit";
import { customFieldKey } from "./csv";
import { lockedFields, movedKeys, moveValues } from "./mapping";

const S = new Date("2026-12-30T10:00:00Z");
const deal = customFieldKey("Deal");
const csv: TableSource = {
  id: "s1",
  kind: "csv",
  config: {
    identity: "email",
    columns: [
      { column: "A", key: "phone" },
      { column: "B", key: "name" },
      { column: "C", key: "email" },
      { column: "D", key: "city" },
      { column: "E", key: deal, label: "Deal" },
    ],
  },
  syncStartedAt: S,
  activeVersion: 3,
};
const crm: TableSource = { id: "s2", kind: "smartnpv", config: {}, syncStartedAt: S, activeVersion: null };
const none = parseClientFilters({});

describe("client filters", () => {
  it("reads the URL and ignores what it does not know", () => {
    expect(parseClientFilters({ status: "nope", page: "-2", version: "x", q: " dana " })).toEqual({ ...none, q: "dana" });
    expect(parseClientFilters({ status: "no_phone", page: "3" })).toMatchObject({ status: "no_phone", page: 3 });
  });

  it("goes back to the first page when a filter changes", () => {
    expect(clientsQuery({ ...none, status: "new", page: 4 }, { q: "a" })).toBe("?q=a&status=new");
    expect(clientsQuery({ ...none, page: 4 })).toBe("");
  });

  it("keeps every status inside the tenant and the source, and hides removed clients elsewhere", () => {
    for (const status of ["" as const, ...CLIENT_STATUSES]) {
      const where = clientsWhere("t1", csv, { ...none, status });
      expect(where).toMatchObject({ tenantId: "t1", sourceId: "s1", removedAt: status === "removed" ? { not: null } : null });
    }
  });

  it("counts new clients by version in a file and by time in a CRM", () => {
    expect(clientsWhere("t1", csv, { ...none, status: "new" }).AND).toEqual([{ addedVersion: 3 }]);
    expect(clientsWhere("t1", crm, { ...none, status: "new" }).AND).toEqual([{ createdAt: { gte: S } }]);
    expect(clientsWhere("t1", { ...crm, syncStartedAt: null }, { ...none, status: "new" }).AND).toEqual([{ id: { in: [] } }]);
  });

  it("finds a phone typed the local way, and filters only by a field the source has", () => {
    expect(JSON.stringify(clientsWhere("t1", csv, { ...none, q: "050-123" }))).toContain('"contains":"50123"');
    expect(clientsWhere("t1", csv, { ...none, field: "nope", value: "x" }).AND).toBeUndefined();
    expect(clientsWhere("t1", csv, { ...none, field: "city", value: "tel" }).AND).toEqual([{ mapped: { path: ["city"], string_contains: "tel", mode: "insensitive" } }]);
  });
});

describe("what can be edited", () => {
  it("locks the field that identifies people", () => {
    expect([...editableKeys(csv)].sort()).toEqual([deal, "city", "name", "phone"].sort());
    expect(editableKeys({ ...csv, config: { ...(csv.config as object), identity: "phone" } }).has("phone")).toBe(false);
  });

  it("allows the phone in a CRM source, but not computed fields or flags", () => {
    const keys = editableKeys(crm);
    expect(keys.has("phone")).toBe(true);
    expect(tableFields(crm).map((f) => f.key)).toEqual(expect.arrayContaining(["started_year", "archive"]));
    expect(keys.has("started_year") || keys.has("archive")).toBe(false);
  });
});

describe("changing the mapping", () => {
  const before = { columns: [{ column: "A", key: "city", label: "" }, { column: "B", key: "company", label: "" }, { column: "C", key: "notes", label: "" }] };
  const after = { columns: [{ column: "A", key: "company", label: "" }, { column: "B", key: "city", label: "" }] };

  it("moves values when two fields swap, and drops a column that is no longer used", () => {
    const moved = movedKeys(before, after);
    expect([...moved]).toEqual([["city", "company"], ["company", "city"], ["notes", null]]);
    expect(moveValues({ city: "1", company: "2", notes: "3", year: 4 }, moved)).toEqual({ company: "1", city: "2", year: 4 });
    expect(moveValues({ company: "2" }, moved)).toEqual({ city: "2" });
  });

  it("keeps phone, name and the identity where they are", () => {
    expect([...lockedFields({ identity: "email" })]).toEqual(["phone", "name", "email"]);
  });
});
