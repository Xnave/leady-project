import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { csvErrorStatus, readCsvForm } from "@/lib/client-sources/csv-request";
import { applyCsv } from "@/lib/client-sources/csv-store";
import { requestSourceSync } from "@/lib/client-sources/dispatch";
import { safeErrorMessage } from "@/lib/client-sources/sync";
import { logError } from "@/lib/logging";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** Save a CSV file as a new source, or as the next version of `sourceId`, and start its sync. */
export async function POST(req: Request) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { tenantId } = access;
  const form = await readCsvForm(req);
  if ("error" in form) return NextResponse.json(form, { status: csvErrorStatus(form.error) });
  const { actorLabel } = await resolveStaffActor();
  const result = await applyCsv(tenantId, { ...form, config: form.config ?? {}, createdBy: actorLabel });
  if ("error" in result) return NextResponse.json(result, { status: csvErrorStatus(result.error) });

  const { sourceId, versionId, unchanged } = result;
  console.log(JSON.stringify({ msg: "client_sources.csv_saved", tenantId, sourceId, versionId, unchanged, actor: actorLabel }));
  if (unchanged) return NextResponse.json({ sourceId, versionId, unchanged, syncStarted: false });
  try {
    await requestSourceSync(tenantId, sourceId, "full");
    return NextResponse.json({ sourceId, versionId, unchanged, syncStarted: true });
  } catch (err) {
    // The file is stored. "Sync now" or the same upload again picks it up from here.
    logError("client_sources.sync_request_failed", err, { tenantId, sourceId, operation: "csv upload" });
    return NextResponse.json({ sourceId, versionId, unchanged, syncStarted: false, error: safeErrorMessage(err, []) }, { status: 502 });
  }
}
