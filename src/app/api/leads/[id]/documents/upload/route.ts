import { NextResponse } from "next/server";
import { attachAdvisorFile } from "@/lib/documents/dossier";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

/** Advisor adds a file to a row already marked received. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await tenantPermissionOr403("documents.request");
  if (access instanceof Response) return access;
  const { id: leadId } = await params;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const slotIds = form?.getAll("slotIds").filter((item): item is string => typeof item === "string" && item.length > 0) ?? [];
  if (!(file instanceof File) || !slotIds.length) {
    return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  }
  const result = await attachAdvisorFile({
    tenantId: access.tenantId,
    leadId,
    slotIds,
    filename: file.name,
    mime: file.type,
    bytes: Buffer.from(await file.arrayBuffer()),
  });
  if (!result.ok) return NextResponse.json(result, { status: result.error === "not_found" ? 404 : 400 });
  return NextResponse.json({ ok: true });
}
