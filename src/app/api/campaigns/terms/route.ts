import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { acceptCampaignTerms } from "@/lib/campaigns/store";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

/** Tenant owner or admin accepts the current campaign terms. */
export async function POST() {
  const access = await tenantPermissionOr403("campaigns.send");
  if (access instanceof Response) return access;
  const { actorLabel } = await resolveStaffActor();
  await acceptCampaignTerms(access.tenantId, actorLabel);
  return NextResponse.json({ ok: true });
}
