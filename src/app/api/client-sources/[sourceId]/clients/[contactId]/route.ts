import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { clientPatchSchema, editClient, removeClient, restoreClient } from "@/lib/client-sources/client-edit";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** Edit one client, take them off the list (`removed: true`), or put them back. */
export async function PATCH(req: Request, { params }: { params: Promise<{ sourceId: string; contactId: string }> }) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId, contactId } = await params;
  const patch = clientPatchSchema.safeParse(await req.json().catch(() => null));
  if (!patch.success) return NextResponse.json({ error: "failed" }, { status: 400 });

  const { tenantId } = access;
  const action = "removed" in patch.data ? (patch.data.removed ? "removed" : "restored") : "edited";
  const result =
    "removed" in patch.data
      ? await (patch.data.removed ? removeClient : restoreClient)(tenantId, sourceId, contactId)
      : await editClient(tenantId, sourceId, contactId, patch.data);
  if ("error" in result) {
    const status = result.error === "not_found" ? 404 : result.error === "busy" || result.error === "changed" ? 409 : 400;
    return NextResponse.json(result, { status });
  }
  const { actorLabel } = await resolveStaffActor();
  console.log(JSON.stringify({ msg: `client_sources.client_${action}`, tenantId, sourceId, contactId, actor: actorLabel }));
  return NextResponse.json(result);
}
