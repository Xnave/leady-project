import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { tenantPermissionOr403 } from "@/lib/tenant-role";
import { bindZernioChannel } from "@/lib/channels/zernio-connect";
import {
  encodeFacebookConnectGrant,
  FACEBOOK_CONNECT_COOKIE,
  userProfileFromCallback,
} from "@/lib/channels/facebook-connect";
import { appOrigin } from "@/lib/request-url";
import type { ZernioPlatform } from "@/lib/zernio";

function providerFromCallback(url: URL): ZernioPlatform {
  const connected = url.searchParams.get("connected") ?? "";
  const platform = url.searchParams.get("platform") ?? "";
  if (connected === "instagram" || platform === "instagram") return "instagram";
  if (connected === "facebook" || platform === "facebook" || url.searchParams.get("tempToken")) {
    return "facebook";
  }
  return "whatsapp";
}

export async function GET(req: Request) {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const { tenantId } = access;
  const url = new URL(req.url);
  const profileId = url.searchParams.get("profileId") ?? "";
  const accountId = url.searchParams.get("accountId") ?? "";
  const username = url.searchParams.get("username") ?? "";
  const tempToken = url.searchParams.get("tempToken") ?? "";
  const provider = providerFromCallback(url);
  const appUrl = appOrigin();
  const fail = (msg: string) =>
    NextResponse.redirect(`${appUrl}/channels?error=${encodeURIComponent(msg)}`);

  const zernioError = url.searchParams.get("error");
  if (zernioError) {
    const detail =
      url.searchParams.get("error_message") ??
      url.searchParams.get("reason") ??
      zernioError;
    console.error("zernio connect callback error", {
      error: zernioError,
      platform: url.searchParams.get("platform"),
      detail,
    });
    return fail(detail);
  }

  if (!profileId) return fail("missing_callback");
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId } });
  if (!tenant?.zernioProfileId || tenant.zernioProfileId !== profileId) {
    return fail("profile_mismatch");
  }

  if (provider === "facebook" && tempToken && !accountId) {
    const pending = NextResponse.redirect(`${appUrl}/channels?facebookPages=1`);
    pending.cookies.set(
      FACEBOOK_CONNECT_COOKIE,
      encodeFacebookConnectGrant({
        profileId,
        tempToken,
        userProfile: userProfileFromCallback(url),
      }),
      { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: process.env.NODE_ENV === "production" },
    );
    return pending;
  }

  if (!accountId) return fail("missing_callback");
  try {
    await bindZernioChannel({
      tenantId,
      profileId,
      accountId,
      identity: username,
      provider,
    });
  } catch (err) {
    console.error("zernio callback bind failed", err);
    return fail("bind_failed");
  }
  const flag = provider === "instagram" ? "instagram" : provider === "facebook" ? "facebook" : "1";
  return NextResponse.redirect(`${appUrl}/channels?connected=${flag}`);
}
