import { NextResponse } from "next/server";
import { z } from "zod";
import { askAdvisorDocuments } from "@/lib/documents/dossier";
import { leadReplyLang } from "@/lib/documents/review-task";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

const Body = z.object({
  slotIds: z.array(z.string().min(1)).min(1).max(30),
});

/** Advisor asks the customer for rows already on the checklist. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await tenantPermissionOr403("documents.request");
  if (access instanceof Response) return access;
  const { tenantId } = access;
  const { id: leadId } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  const lang = await leadReplyLang(tenantId, leadId);
  const result = await askAdvisorDocuments({ tenantId, leadId, slotIds: parsed.data.slotIds, lang });
  if (!result.ok) return NextResponse.json(result, { status: result.error === "not_found" ? 404 : 400 });
  return NextResponse.json({ ok: true });
}
