import { beforeEach, describe, expect, it, vi } from "vitest";
import { customFieldKey, parseCsvConfig } from "@/lib/client-sources/csv";

const db = vi.hoisted(() => ({ contact: { findMany: vi.fn(), groupBy: vi.fn() }, lead: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: db }));
const { contactCounts, sampleLeads, samplePeople } = await import("./sample-people");

const CITY = customFieldKey("City");
const config = parseCsvConfig({
  columns: [
    { column: "Tel", key: "phone", label: "" },
    { column: "Who", key: "name", label: "" },
    { column: "City", key: CITY, label: "City" },
  ],
});
const row = { id: "c1", name: "Dana Levi", phone: "972521234567", mapped: { [CITY]: "Haifa", secret: "123" }, source: { kind: "csv", config } };

beforeEach(() => {
  vi.clearAllMocks();
  db.contact.findMany.mockResolvedValue([row]);
  db.contact.groupBy.mockResolvedValue([{ sourceId: "s1", _count: { _all: 4 } }]);
  db.lead.findMany.mockResolvedValue([]);
});

describe("samplePeople", () => {
  it("reads only this tenant's reachable clients", async () => {
    await samplePeople("t1", { sourceId: "s1" });
    expect(db.contact.findMany.mock.calls[0][0].where).toEqual({ tenantId: "t1", skipped: false, removedAt: null, phoneStatus: "ok", sourceId: "s1" });
    await samplePeople("t1", { sourceId: "all" });
    expect(db.contact.findMany.mock.calls[1][0].where).not.toHaveProperty("sourceId");
    expect(db.contact.findMany.mock.calls[1][0].where.tenantId).toBe("t1");
  });

  it("sends the browser only fields a template can use", async () => {
    const [person] = await samplePeople("t1", { sourceId: "s1" });
    expect(person.mapped).toMatchObject({ [CITY]: "Haifa" });
    expect(person.mapped).not.toHaveProperty("secret");
    expect(person.phone).toBe("052-123-4567");
  });

  it("finds a stored number by its local form, and does not match short digits", async () => {
    await samplePeople("t1", { sourceId: "s1", query: "052-123" });
    expect(db.contact.findMany.mock.calls[0][0].where.OR).toContainEqual({ phone: { contains: "52123" } });
    await samplePeople("t1", { sourceId: "s1", query: "Dana 5" });
    expect(db.contact.findMany.mock.calls[1][0].where.OR).toHaveLength(1);
  });
});

it("scopes picked leads and counts to the tenant", async () => {
  await sampleLeads("t1", ["l1"]);
  expect(db.lead.findMany.mock.calls[0][0].where).toEqual({ tenantId: "t1", id: { in: ["l1"] } });
  expect(await sampleLeads("t1", [])).toEqual([]);
  expect(await contactCounts("t1")).toEqual(new Map([["s1", { reachable: 4, named: 4 }]]));
  expect(db.contact.groupBy.mock.calls[0][0].where.tenantId).toBe("t1");
});
