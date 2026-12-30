import { NextResponse } from "next/server";
import { inngest } from "@/inngest/client";
import { campaignDetail, campaignInputSchema, updateCampaign } from "@/lib/campaigns/manage";
import { campaignRunEvent } from "@/lib/campaigns/run-event";
import { campaignAccessOr403, errorStatus } from "@/lib/campaigns/route-gate";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await campaignAccessOr403();
  if (access instanceof Response) return access;
  const { id } = await params;
  const detail = await campaignDetail(access.tenantId, id);
  if (!detail) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(detail);
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await campaignAccessOr403();
  if (access instanceof Response) return access;
  const { id } = await params;
  const parsed = campaignInputSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const res = await updateCampaign(access.tenantId, id, parsed.data);
  if ("error" in res) return NextResponse.json(res, { status: errorStatus(res.error) });
  if (res.wake) {
    await inngest
      .send(campaignRunEvent(access.tenantId, id, new Date()))
      .catch((err) => console.warn(JSON.stringify({ msg: "campaigns.replan_failed", campaignId: id, error: String(err) })));
  }
  return NextResponse.json(res);
}
