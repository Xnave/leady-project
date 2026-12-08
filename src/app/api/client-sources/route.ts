import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { listClientSources, saveClientSource } from "@/lib/client-sources/store";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** Current tenant: connected CRMs. Responses never include credentials. */
export async function GET() {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  return NextResponse.json({ sources: await listClientSources(access.tenantId) });
}

export async function POST(req: Request) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined;
  const kind = typeof body.kind === "string" ? body.kind : "";
  const label = typeof body.label === "string" ? body.label : undefined;
  const rawCredentials = body.credentials && typeof body.credentials === "object" ? (body.credentials as Record<string, unknown>) : null;
  const credentials =
    rawCredentials && Object.values(rawCredentials).some((v) => typeof v === "string" && v.trim()) ? rawCredentials : undefined;
  const result = await saveClientSource(access.tenantId, { id, kind, label, credentials, config: body.config });
  if ("error" in result) return NextResponse.json(result, { status: result.error === "not_found" ? 404 : 400 });
  const { actorLabel } = await resolveStaffActor();
  console.log(
    JSON.stringify({
      msg: "client_sources.saved",
      tenantId: access.tenantId,
      sourceId: result.source.id,
      kind,
      actor: actorLabel,
      credentialsChanged: Boolean(credentials),
    }),
  );
  return NextResponse.json(result);
}
