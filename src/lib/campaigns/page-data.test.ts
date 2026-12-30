import { expect, it, vi } from "vitest";
import { customFieldKey, parseCsvConfig } from "@/lib/client-sources/csv";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const { mappedTags } = await import("./page-data");

it("offers a CSV source's own mapped columns as template tags, and never the phone", () => {
  const config = parseCsvConfig({
    columns: [
      { column: "Tel", key: "phone", label: "" },
      { column: "Who", key: "name", label: "" },
      { column: "Track", key: customFieldKey("מסלול"), label: "מסלול" },
    ],
  });
  const tags = mappedTags({ kind: "csv", config }, "he", new Map([[customFieldKey("מסלול"), 7]]));
  expect(tags.find((t) => t.key === customFieldKey("מסלול"))).toMatchObject({ label: "מסלול", filled: 7 });
  expect(tags.map((t) => t.key)).not.toContain("phone");
  expect(mappedTags({ kind: "csv", config: null }, "he", new Map())).toEqual([]);
});
