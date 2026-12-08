import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { adminTenantGate, sourceBelongsTo } from "@/lib/client-sources/admin-gate";
import { deleteClientSource } from "@/lib/client-sources/store";

/** Platform admins: remove a tenant CRM source. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; sourceId: string }> }) {
  const { id, sourceId } = await params;
  const denied = await adminTenantGate(id);
  if (denied) return denied;
  if (!(await sourceBelongsTo(id, sourceId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const result = await deleteClientSource(id, sourceId);
  if ("error" in result) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { actorLabel } = await resolveStaffActor();
  console.log(JSON.stringify({ msg: "client_sources.deleted", tenantId: id, sourceId, actor: actorLabel }));
  return NextResponse.json({ ok: true });
}
