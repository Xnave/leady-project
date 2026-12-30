import { CSV_MAX_BYTES } from "./csv-parse";
import { decisionsSchema, type Decisions } from "./owner-changes";

/** The multipart body both CSV routes take: `file`, `config` (JSON), `updateExisting`, `label`, `decisions` (JSON). */
export type CsvForm = {
  bytes: Uint8Array;
  fileName: string;
  sourceId?: string;
  label?: string;
  config?: unknown;
  updateExisting: boolean;
  decisions?: Decisions;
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
  let decisions: Decisions | undefined;
  try {
    const rawConfig = text("config");
    if (rawConfig) config = JSON.parse(rawConfig);
    const rawDecisions = text("decisions");
    if (rawDecisions) decisions = decisionsSchema.parse(JSON.parse(rawDecisions));
  } catch {
    return { error: "bad_mapping" };
  }
  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    fileName: file.name,
    sourceId: text("sourceId"),
    label: text("label"),
    config,
    updateExisting: text("updateExisting") !== "false",
    decisions,
  };
}

export function csvErrorStatus(error: string): number {
  if (error === "not_found") return 404;
  if (error === "busy") return 409;
  return error === "too_large" ? 413 : 400;
}
