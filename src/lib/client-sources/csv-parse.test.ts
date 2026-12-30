import { describe, expect, it } from "vitest";
import { CSV_MAX_BYTES, CSV_MAX_ROWS, CsvError, decodeCsv, isScientificNumber, parseCsv } from "./csv-parse";

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return err instanceof CsvError ? err.code : `other: ${String(err)}`;
  }
  return "no error";
};

describe("parseCsv", () => {
  it("reads quoted cells with commas, quotes and line breaks", () => {
    const t = parseCsv('name,notes\r\n"Cohen, Dana","said ""hi""\nthen left"\r\n');
    expect(t.headers).toEqual(["name", "notes"]);
    expect(t.rows).toEqual([["Cohen, Dana", 'said "hi"\nthen left']]);
  });

  it("keeps a quote inside a plain cell", () => {
    expect(parseCsv('שם,תפקיד\nדנה,עו"ד\n').rows).toEqual([["דנה", 'עו"ד']]);
  });

  it.each([
    [";", "שם;טלפון\nדנה;0501234567"],
    ["\t", "שם\tטלפון\nדנה\t0501234567"],
    [",", "שם,טלפון\nדנה,0501234567"],
  ])("detects the delimiter %j", (delimiter, text) => {
    const t = parseCsv(text);
    expect(t.delimiter).toBe(delimiter);
    expect(t.rows).toEqual([["דנה", "0501234567"]]);
  });

  it("follows Excel's sep= line", () => {
    expect(parseCsv("sep=;\nname;phone\nDana;050").headers).toEqual(["name", "phone"]);
  });

  it("drops blank lines and trailing empty columns, and fills short rows", () => {
    const t = parseCsv("a,b,,\n1,2,,\n\n,,,\n3\n");
    expect(t.headers).toEqual(["a", "b"]);
    expect(t.rows).toEqual([["1", "2"], ["3", ""]]);
  });

  it("names empty and repeated headers", () => {
    expect(parseCsv("phone,,phone\n1,2,3").headers).toEqual(["phone", "#2", "phone (2)"]);
  });

  it("rejects files it cannot read reliably", () => {
    expect(code(() => parseCsv("  \n "))).toBe("empty");
    expect(code(() => parseCsv("name,phone\n"))).toBe("no_rows");
    expect(code(() => parseCsv('name\n"Dana'))).toBe("unclosed_quote");
    expect(code(() => parseCsv(`n\n${"1\n".repeat(CSV_MAX_ROWS + 1)}`))).toBe("too_many_rows");
    expect(parseCsv(`n\n${"1\n".repeat(CSV_MAX_ROWS)}`).rows).toHaveLength(CSV_MAX_ROWS);
  });
});

describe("decodeCsv", () => {
  it("reads UTF-8 with a BOM", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("שם\nדנה")]);
    expect(parseCsv(decodeCsv(bytes)).headers).toEqual(["שם"]);
  });

  it("falls back to Windows-1255 for Hebrew Excel files", () => {
    // שם, line break, דנה
    expect(decodeCsv(new Uint8Array([0xf9, 0xed, 0x0a, 0xe3, 0xf0, 0xe4]))).toBe("שם\nדנה");
  });

  it("reads UTF-16 with a BOM", () => {
    const body = Buffer.from("שם\nדנה", "utf16le");
    expect(parseCsv(decodeCsv(new Uint8Array([0xff, 0xfe, ...body]))).rows).toEqual([["דנה"]]);
  });

  it("rejects an Excel workbook, binary data, and oversized or empty files", () => {
    expect(code(() => decodeCsv(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01])))).toBe("not_text");
    expect(code(() => decodeCsv(new Uint8Array([0x61, 0x00, 0x62])))).toBe("not_text");
    expect(code(() => decodeCsv(new Uint8Array(CSV_MAX_BYTES + 1)))).toBe("too_large");
    expect(code(() => decodeCsv(new Uint8Array()))).toBe("empty");
  });
});

describe("isScientificNumber", () => {
  it("spots phones that Excel shortened", () => {
    expect(isScientificNumber("9.72501E+11")).toBe(true);
    expect(isScientificNumber("0501234567")).toBe(false);
  });
});
