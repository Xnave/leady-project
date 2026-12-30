import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { saveMapping } from "@/lib/client-sources/crm-mapping";
import { mappingSchema } from "@/lib/client-sources/mapping";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** Change which field each file column or CRM field fills. Stored clients move to the new fields. */
export async function PUT(req: Request, { params }: { params: Promise<{ sourceId: string }> }) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId } = await params;
  const body = mappingSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "bad_mapping" }, { status: 400 });
  const result = await saveMapping(access.tenantId, sourceId, body.data.columns);
  if ("error" in result) {
    const status = result.error === "not_found" ? 404 : result.error === "busy" || result.error === "field_in_use" ? 409 : 400;
    return NextResponse.json(result, { status });
  }
  const { actorLabel } = await resolveStaffActor();
  console.log(JSON.stringify({ msg: "client_sources.mapping_changed", tenantId: access.tenantId, sourceId, actor: actorLabel }));
  return NextResponse.json(result);
}
