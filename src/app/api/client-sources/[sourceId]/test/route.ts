import { NextResponse } from "next/server";
import { sourceBelongsTo } from "@/lib/client-sources/admin-gate";
import { testClientSource } from "@/lib/client-sources/store";
import { tenantRoleOr403 } from "@/lib/tenant-role";

export async function POST(_req: Request, { params }: { params: Promise<{ sourceId: string }> }) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId } = await params;
  if (!(await sourceBelongsTo(access.tenantId, sourceId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(await testClientSource(access.tenantId, sourceId));
}
