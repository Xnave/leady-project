import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

const { changedKeys, copiedKeys, crmColumns, describeFields, isSensitive, matchedCatalog, matchedValues, moveEdits, rematch, resolveCrmColumns, storedRow } = await import("./crm-columns");
const { customFieldKey } = await import("./csv");
const { editableKeys } = await import("./client-edit");
const { fieldLabels, tableFields } = await import("./clients-table");
const { httpConnector, mapHttpClient } = await import("./http");
const { mapSmartNpvRow, smartNpvConnector } = await import("./smartnpv");
const { messageFields, messageText, valueReader } = await import("./message-fields");
const { keepOwnerEdits } = await import("./owner-changes");
const { prepareContacts } = await import("./sync");

type Columns = ReturnType<typeof crmColumns>;
const PLAN = customFieldKey("Plan");
const col = (column: string, key: string, label = "", type: Columns[number]["type"] = "text") => ({ column, key, label, type });

const npvRow = {
  uuid: "u1",
  firstname_1: "Dana",
  lastname_1: "Levi",
  phone_1: "0521234567",
  phone_2: "0531234567",
  city_1: "Haifa",
  transaction_bank: "4",
  id_1: "123456789",
  created: "02/12/2026 12:36",
  liabilities: [{ amount: 1 }],
  lead: true,
};
const httpRow = { externalId: "c1", name: "Dana", phone: "0521234567", email: "d@x.co", fields: { town: "Haifa", city: "old", signed_at: "2020-01-15", visits: 3 } };

describe("what the manager can choose from", () => {
  it("lists the fields Smart NPV returned, without the name, the phones and lists", () => {
    const record = mapSmartNpvRow(npvRow)!;
    const fields = describeFields(smartNpvConnector, [smartNpvConnector.clientRow!(record)]);
    const byName = new Map(fields.map((f) => [f.column, f]));
    expect(byName.get("city_1")).toMatchObject({ type: "text", filled: 1, samples: ["Haifa"], sensitive: false });
    expect(byName.get("created")).toMatchObject({ type: "date" });
    expect(byName.get("lead")).toMatchObject({ type: "flag" });
    for (const gone of ["firstname_1", "lastname_1", "phone_1", "phone_2", "liabilities", "checklist"]) expect(byName.has(gone)).toBe(false);
  });

  it("marks personal fields and never sends their values", () => {
    const fields = describeFields(smartNpvConnector, [smartNpvConnector.clientRow!(mapSmartNpvRow(npvRow)!)]);
    expect(fields.find((f) => f.column === "id_1")).toMatchObject({ sensitive: true, filled: 1, samples: [] });
    for (const name of ["id_publishing_1", "birthday_1", "income_part_neto_1_2", "q_medical_problem", "maritalStatus", "nationalId", "ת.ז", "הכנסה חודשית", "asset_current_value", "חוב", "גיל"]) expect([name, isSensitive(name)]).toEqual([name, true]);
    for (const name of ["city_1", "status_id", "external_crm_id", "package", "email_1", "עיר", "רחוב", "לקוח רגיל", "שדה חובה"]) expect([name, isSensitive(name)]).toEqual([name, false]);
  });

  it("reads HTTP fields from `fields` and from next to the name", () => {
    const fields = describeFields(httpConnector, [httpConnector.clientRow!(mapHttpClient(httpRow)!)]);
    expect(fields.map((f) => f.column).sort()).toEqual(["city", "email", "signed_at", "town", "visits"]);
    expect(fields.find((f) => f.column === "visits")?.type).toBe("number");
  });

  it("does not offer our own copies as if the CRM sent them", () => {
    const columns = [col("town", "city"), col("plan", PLAN, "Plan")];
    const row = storedRow(httpConnector, columns, { mapped: { town: "Haifa", city: "Haifa", plan: "Gold", [PLAN]: "Gold" }, raw: {} });
    expect(row).toEqual({ town: "Haifa", plan: "Gold" });
    expect([...copiedKeys(httpConnector.fieldCatalog, columns)]).toEqual(["city", PLAN]);
  });
});

describe("saving the matching", () => {
  it("uses the CSV keys, and keeps the key of a field the connector knows", () => {
    const res = resolveCrmColumns(smartNpvConnector, [
      { column: "city_1", key: "city", label: "" },
      { column: "project", key: "custom", label: " Plan " },
      { column: "transaction_bank", key: "custom", label: "My bank" },
      { column: "created", key: "custom", label: "נפתח", type: "date" },
    ]);
    expect(res).toEqual({
      columns: [col("city_1", "city"), col("project", PLAN, "Plan"), col("transaction_bank", "transaction_bank", "My bank"), col("created", "created", "", "date")],
    });
  });

  it("refuses the phone, a missing name and two columns for one field", () => {
    const problems = (picked: Parameters<typeof resolveCrmColumns>[1]) => {
      const res = resolveCrmColumns(smartNpvConnector, picked);
      return "problems" in res ? res.problems : [];
    };
    expect(problems([{ column: "phone_1", key: "custom", label: "x" }])).toEqual(["bad_mapping"]);
    expect(problems([{ column: "project", key: "custom", label: " " }])).toEqual(["bad_custom_field"]);
    expect(problems([{ column: "city_1", key: "city", label: "" }, { column: "city_2", key: "city", label: "" }])).toEqual(["duplicate_field"]);
  });

  it("knows which keys a campaign could be using change", () => {
    const bank = crmColumns(smartNpvConnector.fieldCatalog, {});
    expect(bank.map((c) => c.key)).toEqual(["transaction_bank"]);
    expect([...changedKeys(bank, [])]).toEqual(["transaction_bank"]);
    expect([...changedKeys(bank, [{ ...bank[0], label: "My bank" }])]).toEqual([]);
    expect([...changedKeys([col("a", "city")], [col("a", "notes")])]).toEqual(["city"]);
  });
});

describe("values", () => {
  const columns = [col("city_1", "city"), col("transaction_bank", "transaction_bank")];

  it("fills new clients during a sync, and changes nothing before the first save", () => {
    const record = mapSmartNpvRow(npvRow)!;
    const at = new Date("2026-12-30");
    const synced = (config: unknown) => prepareContacts(smartNpvConnector, smartNpvConnector.parseConfig(config), [record], at).rows[0].mapped;
    expect(synced({ columns })).toMatchObject({ city: "Haifa", transaction_bank: "4" });
    expect(synced({})).not.toHaveProperty("city");
    expect(synced({ columns: [col("nope", "notes")] })).not.toHaveProperty("notes");
  });

  it("does not let a source field of the same name pass for the matched one", () => {
    const record = mapHttpClient(httpRow)!;
    expect(matchedValues(httpConnector, { columns: [col("town", "city")] }, record)).toEqual({ city: "Haifa" });
    expect(rematch({ town: "", city: "old" }, [], [col("town", "city")], httpConnector.fieldCatalog, { town: "", city: "old" })).toEqual({ town: "" });
  });

  it("fills stored clients without touching what they have", () => {
    const catalog = smartNpvConnector.fieldCatalog;
    const before = crmColumns(catalog, {});
    const row = { city_1: "Haifa", transaction_bank: "9", project: "North" };
    const next = rematch({ transaction_bank: "4", checklist: {} }, before, [...columns, col("project", PLAN, "Plan")], catalog, row);
    expect(next).toEqual({ transaction_bank: "4", checklist: {}, city: "Haifa", [PLAN]: "North" });
    // Moving a field keeps the stored value. Dropping one removes it, but never the connector's own.
    expect(rematch({ city: "Typed", transaction_bank: "4" }, columns, [col("city_1", "notes")], catalog, row)).toEqual({ notes: "Typed", transaction_bank: "4" });
  });

  it("keeps hand edits, including a value cleared by hand", () => {
    const catalog = smartNpvConnector.fieldCatalog;
    const after = [col("city_1", "notes")];
    const edits = moveEdits({ city: "Haifa", transaction_bank: null, name: "Dana" }, columns, after, catalog);
    expect(edits).toEqual({ notes: "Haifa", transaction_bank: null, name: "Dana" });
    expect(rematch({}, columns, after, catalog, { city_1: "Haifa" }, edits)).toEqual({});
  });

  it("asks about a matched field that both sides changed", () => {
    const config = smartNpvConnector.parseConfig({ columns });
    const [row] = prepareContacts(smartNpvConnector, config, [mapSmartNpvRow({ ...npvRow, city_1: "Eilat" })!], new Date()).rows;
    const kept = keepOwnerEdits(row, { name: "Dana Levi", phone: row.phone, mapped: { ...row.mapped, city: "Akko" }, edits: { city: "Haifa" } }, { blankKeeps: false });
    expect(kept.row.mapped.city).toBe("Akko");
    expect(kept.conflicts).toEqual({ city: "Eilat" });
  });
});

describe("where matched fields show up", () => {
  const source = { kind: "smartnpv", config: { columns: [col("city_1", "city"), col("project", PLAN, "Plan"), col("created", "created", "Opened on", "date"), col("lead", customFieldKey("Lead"), "Lead", "flag")] } };

  it("adds columns to the clients table and keeps the ones it had", () => {
    const keys = tableFields(source).map((f) => f.key);
    const had = tableFields({ kind: "smartnpv", config: {} }).map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining([...had, "city", PLAN, "created"]));
    expect(editableKeys(source).has(PLAN)).toBe(true);
    expect(fieldLabels(source).get("created")).toEqual({ he: "Opened on", en: "Opened on" });
  });

  it("offers them in messages, except yes/no fields and ones no longer matched", () => {
    expect(messageFields(source).map((f) => f.key).sort()).toEqual(["city", "created", PLAN].sort());
    expect(messageFields({ kind: "smartnpv", config: {} }).map((f) => f.key)).toEqual(["transaction_bank"]);
    expect(messageFields({ kind: "http", config: {} })).toEqual([]);
  });

  it("sends the bank exactly as before for a source nobody matched", () => {
    const checklist = { borrowers: [] };
    expect(valueReader({ kind: "smartnpv", config: {} })({ transaction_bank: "לאומי", created: "02/12/2026", checklist })).toEqual({ transaction_bank: "לאומי", checklist });
  });

  it("writes dates without the time, and leaves out empty ones", () => {
    expect(messageText("02/12/2026 12:36", "date")).toBe("02/12/2026");
    expect(messageText("2020-01-15T10:00:00Z", "date")).toBe("15/01/2020");
    expect(messageText("00/00/0000", "date")).toBe("");
    expect(messageText("March 2020", "date")).toBe("March 2020");
    expect(messageText(1200, "number")).toBe("1200");
    expect(messageText({ a: 1 }, "text")).toBe("");
  });

  it("names a matched field in the language of the screen until it is renamed", () => {
    const [bank] = matchedCatalog(smartNpvConnector.fieldCatalog, [col("transaction_bank", "transaction_bank")]);
    expect(bank.label).toEqual({ he: "בנק", en: "Bank" });
  });
});
