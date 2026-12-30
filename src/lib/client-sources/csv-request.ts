import { CSV_MAX_BYTES } from "./csv-parse";

/** The multipart body both CSV routes take: `file`, `config` (JSON), `updateExisting`, `label`. */
export type CsvForm = {
  bytes: Uint8Array;
  fileName: string;
  sourceId?: string;
  label?: string;
  config?: unknown;
  updateExisting: boolean;
};

export async function readCsvForm(req: Request): Promise<CsvForm | { error: "file_required" | "too_large" | "bad_mapping" }> {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return { error: "file_required" };
  if (file.size > CSV_MAX_BYTES) return { error: "too_large" };
  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  let config: unknown;
  const rawConfig = text("config");
  if (rawConfig) {
    try {
      config = JSON.parse(rawConfig);
    } catch {
      return { error: "bad_mapping" };
    }
  }
  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    fileName: file.name,
    sourceId: text("sourceId"),
    label: text("label"),
    config,
    updateExisting: text("updateExisting") !== "false",
  };
}

export function csvErrorStatus(error: string): number {
  if (error === "not_found") return 404;
  if (error === "busy") return 409;
  return error === "too_large" ? 413 : 400;
}
