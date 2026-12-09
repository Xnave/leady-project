import { NextResponse } from "next/server";
import { sourceBelongsTo } from "@/lib/client-sources/admin-gate";
import { requestSourceSync } from "@/lib/client-sources/dispatch";
import { safeErrorMessage } from "@/lib/client-sources/sync";
import { logError } from "@/lib/logging";
import { tenantRoleOr403 } from "@/lib/tenant-role";

export async function POST(_req: Request, { params }: { params: Promise<{ sourceId: string }> }) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId } = await params;
  if (!(await sourceBelongsTo(access.tenantId, sourceId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    return NextResponse.json(await requestSourceSync(access.tenantId, sourceId, "full"));
  } catch (err) {
    logError("client_sources.sync_request_failed", err, { tenantId: access.tenantId, sourceId, operation: "request sync" });
    return NextResponse.json({ error: safeErrorMessage(err, []) }, { status: 502 });
  }
}
