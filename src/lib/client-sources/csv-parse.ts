/**
 * CSV text to rows. Pure: no database, no field mapping.
 * Covers what spreadsheets really export: quoted cells, comma / semicolon / tab,
 * UTF-8 or UTF-16 with a BOM, and Windows-1255 from Hebrew Excel.
 */

export const CSV_MAX_BYTES = 4 * 1024 * 1024;
/** Matches the campaign audience cap. */
export const CSV_MAX_ROWS = 20_000;
export const CSV_MAX_COLUMNS = 100;
const MAX_CELL = 2_000;

export type CsvErrorCode = "empty" | "too_large" | "too_many_rows" | "too_many_columns" | "unclosed_quote" | "no_rows" | "not_text";

export class CsvError extends Error {
  constructor(readonly code: CsvErrorCode) {
    super(code);
    this.name = "CsvError";
  }
}

export type CsvTable = {
  headers: string[];
  /** Same length as `headers`; missing cells are "". */
  rows: string[][];
  delimiter: string;
};

export function decodeCsv(bytes: Uint8Array): string {
  if (bytes.length === 0) throw new CsvError("empty");
  if (bytes.length > CSV_MAX_BYTES) throw new CsvError("too_large");
  // An .xlsx renamed to .csv is a zip archive.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) throw new CsvError("not_text");
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.includes(0)) throw new CsvError("not_text");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1255").decode(bytes);
  }
}

/** The delimiter that appears most often outside quotes in the first non-empty line. */
export function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  let sawText = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) {
      if (sawText) break;
    } else if (!quoted && ch in counts) counts[ch] += 1;
    if (ch.trim()) sawText = true;
  }
  let best = ",";
  for (const d of [";", "\t"]) if (counts[d] > counts[best]) best = d;
  return best;
}

function readRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  /** The current cell was quoted, so later text up to the delimiter is kept as is. */
  let wasQuoted = false;

  const endCell = () => {
    record.push(cell.trim().slice(0, MAX_CELL));
    cell = "";
    wasQuoted = false;
  };
  const endRecord = () => {
    endCell();
    if (record.some((c) => c !== "")) {
      if (record.length > CSV_MAX_COLUMNS && record.slice(CSV_MAX_COLUMNS).some((c) => c !== "")) {
        throw new CsvError("too_many_columns");
      }
      records.push(record);
      // +1 for the header line.
      if (records.length > CSV_MAX_ROWS + 1) throw new CsvError("too_many_rows");
    }
    record = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
      continue;
    }
    // A quote opens a quoted cell only at its start: עו"ד and 12" are plain text.
    if (ch === '"' && !wasQuoted && cell.trim() === "") {
      quoted = true;
      wasQuoted = true;
      cell = "";
    } else if (ch === delimiter) endCell();
    else if (ch === "\n") endRecord();
    else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      endRecord();
    } else cell += ch;
  }
  if (quoted) throw new CsvError("unclosed_quote");
  if (cell !== "" || record.length) endRecord();
  return records;
}

/** Unique, non-empty names, so a column can be referred to by its header. */
function uniqueHeaders(raw: string[], width: number): string[] {
  const used = new Set<string>();
  return Array.from({ length: width }, (_, i) => {
    const base = (raw[i] ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || `#${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
    used.add(name);
    return name;
  });
}

export function parseCsv(input: string): CsvTable {
  let text = input.replace(/^\uFEFF/, "");
  // Excel writes this hint as the first line of some exports.
  const hint = text.match(/^sep=(.)\r?\n/i);
  if (hint) text = text.slice(hint[0].length);
  if (!text.trim()) throw new CsvError("empty");

  const delimiter = hint?.[1] ?? detectDelimiter(text);
  const [head, ...body] = readRecords(text, delimiter);
  if (!head) throw new CsvError("empty");
  if (!body.length) throw new CsvError("no_rows");

  // Trailing blank columns are common in exports; keep only the ones that hold something.
  const lastFilled = (r: string[]) => r.reduce((last, c, i) => (c !== "" ? i + 1 : last), 0);
  const width = body.reduce((w, r) => Math.max(w, lastFilled(r)), lastFilled(head));
  return {
    headers: uniqueHeaders(head, width),
    rows: body.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? "")),
    delimiter,
  };
}

/** Excel shows long numbers as 9.72501E+11. The missing digits are gone, so it is not a phone. */
export function isScientificNumber(value: string): boolean {
  return /^\d(?:[.,]\d+)?e\+?\d{1,2}$/i.test(value.trim());
}
