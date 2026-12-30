import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { answerReviews } from "@/lib/client-sources/client-edit";
import { decisionsSchema } from "@/lib/client-sources/owner-changes";
import { tenantRoleOr403 } from "@/lib/tenant-role";

/** The owner's answers to what a sync left open: conflicts with their edits, and removed clients. */
export async function POST(req: Request, { params }: { params: Promise<{ sourceId: string }> }) {
  const access = await tenantRoleOr403("manager");
  if (access instanceof Response) return access;
  const { sourceId } = await params;
  const decisions = decisionsSchema.safeParse(await req.json().catch(() => null));
  if (!decisions.success) return NextResponse.json({ error: "failed" }, { status: 400 });
  const result = await answerReviews(access.tenantId, sourceId, decisions.data);
  if ("error" in result) return NextResponse.json(result, { status: result.error === "busy" ? 409 : 404 });
  const { actorLabel } = await resolveStaffActor();
  console.log(JSON.stringify({ msg: "client_sources.reviewed", tenantId: access.tenantId, sourceId, applied: result.applied, actor: actorLabel }));
  return NextResponse.json(result);
}
