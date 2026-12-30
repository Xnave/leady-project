import { NextResponse } from "next/server";
import { csvErrorStatus, readCsvForm } from "@/lib/client-sources/csv-request";
import { previewCsv } from "@/lib/client-sources/csv-store";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** What saving this file would add, update and leave alone. Writes nothing. */
export async function POST(req: Request) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const form = await readCsvForm(req);
  if ("error" in form) return NextResponse.json(form, { status: csvErrorStatus(form.error) });
  const result = await previewCsv(access.tenantId, form);
  if ("error" in result) return NextResponse.json(result, { status: csvErrorStatus(result.error) });
  return NextResponse.json(result);
}
