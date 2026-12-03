import { NextResponse } from "next/server";
import { replyPausePhone } from "@/lib/channels/reply-pause";
import { prisma } from "@/lib/db";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

function phoneFrom(body: { phone?: unknown }): string {
  return replyPausePhone(typeof body.phone === "string" ? body.phone : "");
}

export async function GET() {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const rows = await prisma.suppression.findMany({
    where: { tenantId: access.tenantId },
    select: { phone: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ phones: rows.map((row) => row.phone) });
}

export async function POST(req: Request) {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const body = (await req.json().catch(() => ({}))) as { phone?: unknown };
  const phone = phoneFrom(body);
  if (!phone) return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
  await prisma.suppression.upsert({
    where: { tenantId_phone: { tenantId: access.tenantId, phone } },
    update: {},
    create: { tenantId: access.tenantId, phone, reason: "manual", source: "channels" },
  });
  return GET();
}

export async function DELETE(req: Request) {
  const access = await tenantPermissionOr403("channels.manage");
  if (access instanceof Response) return access;
  const body = (await req.json().catch(() => ({}))) as { phone?: unknown };
  const phone = phoneFrom(body);
  if (!phone) return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
  await prisma.suppression.deleteMany({
    where: { tenantId: access.tenantId, phone },
  });
  return GET();
}
