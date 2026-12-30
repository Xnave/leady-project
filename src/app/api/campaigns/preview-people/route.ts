import { NextResponse } from "next/server";
import { campaignAccessOr403 } from "@/lib/campaigns/route-gate";
import { samplePeople } from "@/lib/campaigns/sample-people";

/** Find a client to preview the message for, by name or phone. Works before the campaign is saved. */
export async function GET(req: Request) {
  const access = await campaignAccessOr403();
  if (access instanceof Response) return access;
  const url = new URL(req.url);
  const people = await samplePeople(access.tenantId, {
    sourceId: url.searchParams.get("source") || "all",
    query: (url.searchParams.get("q") ?? "").slice(0, 80),
  });
  return NextResponse.json({ people });
}
