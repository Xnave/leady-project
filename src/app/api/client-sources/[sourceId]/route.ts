import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { deleteClientSource } from "@/lib/client-sources/store";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** Current tenant: remove a CRM source (and its synced contacts). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ sourceId: string }> }) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId } = await params;
  const result = await deleteClientSource(access.tenantId, sourceId);
  if ("error" in result) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { actorLabel } = await resolveStaffActor();
  console.log(JSON.stringify({ msg: "client_sources.deleted", tenantId: access.tenantId, sourceId, actor: actorLabel }));
  return NextResponse.json({ ok: true });
}
