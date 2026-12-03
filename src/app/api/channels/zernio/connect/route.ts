import { NextResponse } from "next/server";
import { tenantPermissionOr403 } from "@/lib/tenant-role";
import { ensureZernioProfile } from "@/lib/channels/zernio-connect";
import { zernioConfigured, zernioConnectUrl, type ZernioPlatform } from "@/lib/zernio";
import { appOrigin } from "@/lib/request-url";

function parsePlatform(value: unknown): ZernioPlatform {
  if (value === "instagram" || value === "facebook") return value;
  return "whatsapp";
}

export async function POST(req: Request) {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const { tenantId } = access;
  if (!zernioConfigured()) {
    return NextResponse.json({ error: "Zernio is not configured" }, { status: 400 });
  }
  let provider: ZernioPlatform = "whatsapp";
  try {
    const body = (await req.json().catch(() => ({}))) as { provider?: string };
    provider = parsePlatform(body.provider);
  } catch {
    provider = "whatsapp";
  }
  try {
    const profileId = await ensureZernioProfile(tenantId);
    const appUrl = appOrigin();
    const redirectUrl = `${appUrl}/api/channels/zernio/callback`;
    const url = await zernioConnectUrl({ platform: provider, profileId, redirectUrl });
    return NextResponse.json({ url });
  } catch (err) {
    console.error("zernio connect start failed", err);
    const message = err instanceof Error ? err.message : "Could not start connect";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
