import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  decodeFacebookConnectGrant,
  FACEBOOK_CONNECT_COOKIE,
} from "@/lib/channels/facebook-connect";
import { bindZernioChannel } from "@/lib/channels/zernio-connect";
import { prisma } from "@/lib/db";
import { tenantPermissionOr403 } from "@/lib/tenant-role";
import { listFacebookPages, selectFacebookPage } from "@/lib/zernio";

async function grantForTenant(tenantId: string) {
  const jar = await cookies();
  const raw = jar.get(FACEBOOK_CONNECT_COOKIE)?.value ?? "";
  const grant = decodeFacebookConnectGrant(raw);
  if (!grant) return null;
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId },
    select: { zernioProfileId: true },
  });
  if (!tenant?.zernioProfileId || tenant.zernioProfileId !== grant.profileId) return null;
  return grant;
}

function clearGrant(res: NextResponse) {
  res.cookies.set(FACEBOOK_CONNECT_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}

/** Pages the signed-in Facebook user can connect. */
export async function GET() {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const grant = await grantForTenant(access.tenantId);
  if (!grant) return NextResponse.json({ error: "expired" }, { status: 400 });
  try {
    const pages = await listFacebookPages({ profileId: grant.profileId, tempToken: grant.tempToken });
    return NextResponse.json({
      pages: pages.map((page) => ({ id: page.id, name: page.name, username: page.username })),
    });
  } catch (err) {
    console.error("facebook page list failed", err);
    return NextResponse.json({ error: "list_failed" }, { status: 502 });
  }
}

/** Finish the Facebook Page connection and bind it to this tenant. */
export async function POST(req: Request) {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const grant = await grantForTenant(access.tenantId);
  if (!grant) return NextResponse.json({ error: "expired" }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as { pageId?: string };
  const pageId = body.pageId?.trim() ?? "";
  if (!pageId) return NextResponse.json({ error: "empty" }, { status: 400 });
  try {
    const account = await selectFacebookPage({
      profileId: grant.profileId,
      pageId,
      tempToken: grant.tempToken,
      userProfile: grant.userProfile,
    });
    await bindZernioChannel({
      tenantId: access.tenantId,
      profileId: grant.profileId,
      accountId: account.accountId,
      identity: account.identity,
      provider: "facebook",
    });
    return clearGrant(NextResponse.json({ ok: true }));
  } catch (err) {
    console.error("facebook page select failed", err);
    const message = err instanceof Error ? err.message : "bind_failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
