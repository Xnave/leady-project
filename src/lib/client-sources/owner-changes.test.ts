import { describe, expect, it } from "vitest";
import { rowHash, type StoredContact } from "./csv-delta";
import { planFile } from "./csv-store";
import { decisionsChangeData, keepOwnerEdits, NO_DECISIONS, parseDecisions, recordEdit, removedOutcome } from "./owner-changes";
import type { ContactUpsert } from "./sync";

const row = (patch: Partial<ContactUpsert> = {}): ContactUpsert => ({
  externalId: "1",
  phone: "972501111111",
  phoneStatus: "ok",
  name: "Dana",
  mapped: { city: "Haifa" },
  raw: {},
  startedAt: { date: null, source: "", confidence: "" },
  sourceUpdatedAt: null,
  leadId: null,
  skipped: false,
  ...patch,
});
/** The owner changed the city from Haifa to Tel Aviv. */
const edited = { phone: "972501111111", name: "Dana", mapped: { city: "Tel Aviv" }, contentHash: "", edits: { city: "Haifa" } };

describe("keepOwnerEdits", () => {
  it("keeps the owner's value without asking while the source says the same as before", () => {
    const res = keepOwnerEdits(row(), edited, { blankKeeps: true });
    expect(res).toMatchObject({ row: { mapped: { city: "Tel Aviv" } }, edits: { city: "Haifa" }, conflicts: {} });
  });

  it("asks when the source changed the same field, and keeps the owner's value meanwhile", () => {
    const res = keepOwnerEdits(row({ mapped: { city: "Eilat" } }), edited, { blankKeeps: true });
    expect(res).toMatchObject({ row: { mapped: { city: "Tel Aviv" } }, edits: { city: "Haifa" }, conflicts: { city: "Eilat" } });
  });

  it("takes other fields from the source without asking", () => {
    const res = keepOwnerEdits(row({ name: "Dana L", mapped: { city: "Haifa", company: "New" } }), edited, { blankKeeps: true });
    expect(res.row).toMatchObject({ name: "Dana L", mapped: { city: "Tel Aviv", company: "New" } });
    expect(res.conflicts).toEqual({});
  });

  it("applies an answer, and does not ask again about a value the owner turned down", () => {
    const file = row({ mapped: { city: "Eilat" } });
    expect(keepOwnerEdits(file, edited, { blankKeeps: true, answers: { city: "source" } })).toMatchObject({ row: { mapped: { city: "Eilat" } }, edits: {}, conflicts: {} });
    const mine = keepOwnerEdits(file, edited, { blankKeeps: true, answers: { city: "mine" } });
    expect(mine).toMatchObject({ row: { mapped: { city: "Tel Aviv" } }, edits: { city: "Eilat" }, conflicts: {} });
    expect(keepOwnerEdits(file, { ...edited, edits: mine.edits }, { blankKeeps: true }).conflicts).toEqual({});
  });

  it("forgets the edit once the source agrees with it", () => {
    expect(keepOwnerEdits(row({ mapped: { city: "Tel Aviv" } }), edited, { blankKeeps: true })).toMatchObject({ edits: {}, conflicts: {} });
  });

  it("reads an empty cell as no news in a file, and as a change in a CRM", () => {
    const blank = row({ mapped: {} });
    expect(keepOwnerEdits(blank, edited, { blankKeeps: true }).conflicts).toEqual({});
    expect(keepOwnerEdits(blank, edited, { blankKeeps: false }).conflicts).toEqual({ city: null });
  });

  it("never lets a missing phone replace one the owner typed", () => {
    const res = keepOwnerEdits(row({ phone: "", phoneStatus: "missing" }), { ...edited, edits: { phone: "" } }, { blankKeeps: false });
    expect(res).toMatchObject({ row: { phone: "972501111111", phoneStatus: "ok" }, conflicts: {} });
  });
});

describe("removedOutcome", () => {
  it("asks, and stops asking about the same values after a no", () => {
    const hash = rowHash(row());
    expect(removedOutcome(row(), {}, undefined)).toEqual({ kind: "ask", hash });
    expect(removedOutcome(row(), {}, false)).toEqual({ kind: "keep", hash });
    expect(removedOutcome(row(), { reviewedHash: hash }, undefined).kind).toBe("answered");
    expect(removedOutcome(row({ name: "Other" }), { reviewedHash: hash }, undefined).kind).toBe("ask");
    expect(removedOutcome(row(), { reviewedHash: hash }, true).kind).toBe("readd");
  });
});

describe("recordEdit", () => {
  it("remembers the source's value once, and forgets it when the edit is undone", () => {
    const once = recordEdit({}, "city", "Haifa", "Tel Aviv");
    expect(once).toEqual({ city: "Haifa" });
    expect(recordEdit(once, "city", "Tel Aviv", "Eilat")).toEqual({ city: "Haifa" });
    expect(recordEdit(once, "city", "Tel Aviv", "Haifa")).toEqual({});
  });
});

describe("decisions", () => {
  it("falls back to no answers when the stored value cannot be read", () => {
    expect(parseDecisions({ fields: { a: { city: "both" } } })).toEqual(NO_DECISIONS);
  });

  it("leaving a removed client out changes nothing", () => {
    expect(decisionsChangeData({ fields: {}, readd: { a: false } })).toBe(false);
    expect(decisionsChangeData({ fields: {}, readd: { a: true } })).toBe(true);
    expect(decisionsChangeData({ fields: { a: { city: "mine" } }, readd: {} })).toBe(true);
  });
});

describe("planFile", () => {
  const removed = { ...edited, edits: {}, removedAt: new Date() };

  it("lists a conflict and a removed client instead of counting them", () => {
    const plan = planFile([row({ mapped: { city: "Eilat" } }), row({ externalId: "2" })], new Map<string, StoredContact>([["1", edited], ["2", removed]]), true);
    expect([...plan.conflicts]).toEqual([["1", { city: "Eilat" }]]);
    expect(plan.removed).toEqual(["2"]);
    expect(plan.delta).toEqual({ created: 0, updated: 0, unchanged: 1, kept: 0, missing: 0 });
  });

  it("does not ask when stored people are not updated, and does not miss removed ones", () => {
    expect(planFile([row({ mapped: { city: "Eilat" } })], new Map([["1", edited]]), false).conflicts.size).toBe(0);
    expect(planFile([], new Map([["2", removed]]), true).delta.missing).toBe(0);
  });
});
