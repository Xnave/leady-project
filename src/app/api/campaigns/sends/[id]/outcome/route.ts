import { NextResponse } from "next/server";
import { setManualOutcome } from "@/lib/campaigns/classify";
import { campaignAccessOr403, errorStatus } from "@/lib/campaigns/route-gate";

/** The owner sets the label of one recipient's reply. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await campaignAccessOr403();
  if (access instanceof Response) return access;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { outcome?: unknown };
  if (typeof body.outcome !== "string") return NextResponse.json({ error: "invalid" }, { status: 400 });
  const res = await setManualOutcome(access.tenantId, id, body.outcome);
  if ("error" in res) return NextResponse.json(res, { status: errorStatus(res.error) });
  return NextResponse.json(res);
}
