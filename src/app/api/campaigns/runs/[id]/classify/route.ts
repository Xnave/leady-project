import { NextResponse } from "next/server";
import { inngest } from "@/inngest/client";
import { classifyCampaignReply, sendsToReclassify } from "@/lib/campaigns/classify";
import { campaignReclassifyEvent } from "@/lib/campaigns/run-event";
import { campaignAccessOr403, errorStatus } from "@/lib/campaigns/route-gate";
import { isProductionRuntime } from "@/lib/dev-auth-bypass";

const BATCH = 500;

/** Classify again: one recipient (`sendId`), or everyone who answered. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await campaignAccessOr403();
  if (access instanceof Response) return access;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { sendId?: unknown };
  const { tenantId } = access;
  const ids = await sendsToReclassify(tenantId, id, typeof body.sendId === "string" ? body.sendId : undefined);
  if ("error" in ids) return NextResponse.json(ids, { status: errorStatus(ids.error) });
  // Like "Run now": without the production worker the work happens here.
  if (!isProductionRuntime()) {
    for (const sendId of ids) await classifyCampaignReply(tenantId, sendId);
    return NextResponse.json({ ok: true, queued: false, count: ids.length });
  }
  for (let i = 0; i < ids.length; i += BATCH) {
    await inngest.send(ids.slice(i, i + BATCH).map((sendId) => campaignReclassifyEvent(tenantId, sendId)));
  }
  return NextResponse.json({ ok: true, queued: true, count: ids.length });
}
