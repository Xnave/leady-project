import { expect, it } from "vitest";
import type { EditorSource } from "./page-data";
import { missingCount, variableFields } from "./variable-fields";

const list: EditorSource = {
  id: "a",
  label: "List",
  kind: "csv",
  tags: [{ key: "city", label: "City", filled: 8 }],
  reachable: 10,
  named: 9,
  updated: "",
  syncs: false,
  people: [],
};
const spec = (over: object) => ({ source: "mapped" as const, value: "", fallback: "", key: "city", ...over });

it("offers the borrower's name only for a document source, and nothing with no source", () => {
  expect(variableFields(list)).toMatchObject({ source: { id: "a", name: "List" }, total: 10, borrower: false });
  expect(variableFields({ ...list, kind: "smartnpv", label: "" })).toMatchObject({ source: { name: "smartnpv" }, borrower: true });
  expect(variableFields(undefined)).toMatchObject({ source: null, tags: [], total: 0 });
});

it("counts who would be skipped, unless there is text for them", () => {
  const fields = variableFields(list);
  expect(missingCount(spec({}), fields)).toBe(2);
  expect(missingCount(spec({ fallback: "here" }), fields)).toBe(0);
  expect(missingCount(spec({ source: "first_name", key: "" }), fields)).toBe(1);
  expect(missingCount(spec({ source: "business_name", key: "" }), fields)).toBe(0);
  expect(missingCount(spec({}), variableFields(undefined))).toBe(0);
});
