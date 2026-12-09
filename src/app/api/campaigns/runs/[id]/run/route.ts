import { NextResponse } from "next/server";
import { requestCampaignRun } from "@/lib/campaigns/dispatch";
import { campaignAccessOr403, errorStatus } from "@/lib/campaigns/route-gate";

/** Manual Run now — same worker path as confirm/resume, with kick guardrails. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await campaignAccessOr403();
  if (access instanceof Response) return access;
  const { id } = await params;
  const res = await requestCampaignRun(access.tenantId, id);
  if ("error" in res) return NextResponse.json(res, { status: errorStatus(res.error) });
  return NextResponse.json(res);
}
