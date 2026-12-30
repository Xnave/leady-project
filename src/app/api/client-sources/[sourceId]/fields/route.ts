import { NextResponse } from "next/server";
import { listCrmFields } from "@/lib/client-sources/crm-mapping";
import { tenantRoleOr403 } from "@/lib/tenant-role";

type Context = { params: Promise<{ sourceId: string }> };

async function list({ params }: Context, live: boolean) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId } = await params;
  const result = await listCrmFields(access.tenantId, sourceId, live);
  if ("error" in result) return NextResponse.json(result, { status: result.error === "not_found" ? 404 : 502 });
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}

/** Fields the owner can match, from the clients already stored. */
export async function GET(_req: Request, context: Context) {
  return list(context, false);
}

/** The same, after reading one page from the CRM. No client is saved. */
export async function POST(_req: Request, context: Context) {
  return list(context, true);
}
