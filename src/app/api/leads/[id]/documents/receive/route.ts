import { NextResponse } from "next/server";
import { z } from "zod";
import { acceptAdvisorDocuments } from "@/lib/documents/dossier";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

const Body = z.object({
  slotIds: z.array(z.string().min(1)).min(1).max(30),
});

/** Advisor marks checklist rows as already received. No customer file is stored. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await tenantPermissionOr403("documents.request");
  if (access instanceof Response) return access;
  const { id: leadId } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  const result = await acceptAdvisorDocuments({ tenantId: access.tenantId, leadId, slotIds: parsed.data.slotIds });
  if (!result.ok) return NextResponse.json(result, { status: result.error === "not_found" ? 404 : 400 });
  return NextResponse.json({ ok: true });
}
