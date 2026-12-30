import { describe, expect, it } from "vitest";
import {
  createCsvConnector,
  csvFieldCatalog,
  customFieldKey,
  missingColumns,
  parseCsvConfig,
  planCsvRows,
  resolveColumns,
  suggestColumns,
} from "./csv";

const HEADERS = ["שם", "טלפון", "מספר לקוח", "מסלול"];
const columns = [
  { column: "טלפון", key: "phone" },
  { column: "שם", key: "name" },
  { column: "מסלול", key: customFieldKey("מסלול"), label: "מסלול" },
];
const config = parseCsvConfig({ columns });

describe("suggestColumns", () => {
  it("recognizes Hebrew and English headers and leaves the rest out", () => {
    expect(suggestColumns(HEADERS).map((c) => [c.column, c.key])).toEqual([["טלפון", "phone"], ["שם", "name"]]);
    expect(suggestColumns(["Full_Name", "Mobile", "City"]).map((c) => c.key)).toEqual(["phone", "name", "city"]);
  });
});

describe("parseCsvConfig", () => {
  const messages = (raw: unknown) => {
    try {
      parseCsvConfig(raw);
      return [];
    } catch (err) {
      return (err as { issues: { message: string }[] }).issues.map((i) => i.message);
    }
  };

  it("requires phone, name and a mapped identity", () => {
    expect(messages({ columns: [columns[1]] })).toEqual(["phone_required", "identity_not_mapped"]);
    expect(messages({ columns: [columns[0]] })).toEqual(["name_required"]);
    expect(messages({ columns, identity: "email" })).toEqual(["identity_not_mapped"]);
  });

  it("rejects a field or a column used twice", () => {
    expect(messages({ columns: [...columns, { column: "מספר לקוח", key: "phone" }] })).toEqual(["duplicate_field"]);
    expect(messages({ columns: [...columns, { column: "שם", key: "notes" }] })).toEqual(["duplicate_column"]);
  });
});

describe("planCsvRows", () => {
  it("treats differently written phones as one person and keeps the first", () => {
    const plan = planCsvRows(
      HEADERS,
      [
        ["דנה", "050-1234567", "1", "א"],
        ["דנה כהן", "+972 50 123 4567", "2", "ב"],
        ["אבי", "501234568", "3", ""],
      ],
      config,
    );
    expect(plan.records.map((r) => [r.externalId, r.name])).toEqual([["972501234567", "דנה"], ["972501234568", "אבי"]]);
    expect(plan.problems.duplicate).toBe(1);
    expect(plan.examples).toEqual([{ row: 2, problem: "duplicate" }]);
    // The blank cell is absent, so it cannot erase a saved value.
    expect(plan.records[1].fields).toEqual({});
  });

  it("counts rows without a usable phone", () => {
    const plan = planCsvRows(HEADERS, [["א", "", "", ""], ["ב", "123", "", ""], ["ג", "9.72501E+11", "", ""]], config);
    expect(plan.records).toEqual([]);
    expect(plan.problems).toMatchObject({ missing_phone: 1, invalid_phone: 2 });
  });

  it("matches by another column when chosen, so a phone can change", () => {
    const byNumber = parseCsvConfig({
      columns: [...columns, { column: "מספר לקוח", key: customFieldKey("מספר לקוח"), label: "מספר לקוח" }],
      identity: customFieldKey("מספר לקוח"),
    });
    const plan = planCsvRows(HEADERS, [["דנה", "0501234567", "A-7", ""], ["דנה", "0509999999", " a-7 ", ""], ["אבי", "0501234568", "", ""]], byNumber);
    expect(plan.records.map((r) => r.externalId)).toEqual(["a-7"]);
    expect(plan.problems).toMatchObject({ duplicate: 1, missing_identity: 1 });
  });
});

describe("csv connector", () => {
  it("reads one stored chunk per page", async () => {
    const chunks = [[{ שם: "דנה", טלפון: "0501234567" }], [{ שם: "אבי", טלפון: "0501234568" }]];
    const connector = createCsvConnector(async (_v, i) => (chunks[i] ? { rows: chunks[i], hasMore: i + 1 < chunks.length } : null));
    const session = await connector.authenticate({ versionId: "v1" }, config);
    const first = await connector.fetchClients(session, config, { cursor: null, updatedSince: null });
    expect(first).toMatchObject({ clients: [{ name: "דנה" }], nextCursor: "v1:1" });
    const second = await connector.fetchClients(session, config, { cursor: "v1:1", updatedSince: null });
    expect(second).toMatchObject({ clients: [{ name: "אבי" }], nextCursor: null });
    await expect(connector.fetchClients(session, config, { cursor: "v1:2", updatedSince: null })).rejects.toThrow("upload the file again");
    await expect(connector.fetchClients(session, config, { cursor: "v0:1", updatedSince: null })).rejects.toThrow("newer file");
  });
});

describe("fields", () => {
  it("lists only mapped fields, with custom ones usable in templates", () => {
    const catalog = csvFieldCatalog(config);
    expect(catalog.map((f) => f.key)).toEqual(["phone", "name", customFieldKey("מסלול")]);
    expect(catalog[2]).toMatchObject({ label: { he: "מסלול" }, agentVisible: true });
  });

  it("reports mapped columns that a new file lacks", () => {
    expect(missingColumns(["שם", "טלפון"], config)).toEqual(["מסלול"]);
  });
});

describe("resolveColumns", () => {
  it("makes keys for named custom fields and finds the identity by its column", () => {
    const raw = {
      columns: [
        { column: "Tel", key: "phone", label: "" },
        { column: "Who", key: "name", label: "" },
        { column: "No.", key: "custom", label: " Client number " },
      ],
      identity: "column:No.",
    };
    const config = parseCsvConfig(resolveColumns(raw));
    expect(config.columns[2]).toEqual({ column: "No.", key: customFieldKey("Client number"), label: "Client number" });
    expect(config.identity).toBe(customFieldKey("Client number"));
  });

  it("rejects a custom field without a name and an identity that is not mapped", () => {
    const base = [
      { column: "Tel", key: "phone", label: "" },
      { column: "Who", key: "name", label: "" },
    ];
    expect(() => parseCsvConfig(resolveColumns({ columns: [...base, { column: "X", key: "custom", label: " " }] }))).toThrow("bad_custom_field");
    expect(() => parseCsvConfig(resolveColumns({ columns: base, identity: "column:X" }))).toThrow("identity_not_mapped");
  });
});
