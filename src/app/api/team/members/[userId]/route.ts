import { NextResponse } from "next/server";
import { removeMember, requireTeamPermission, updateMemberRole } from "@/lib/team";

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ userId: string }> },
) {
  try {
    const actor = await requireTeamPermission("team.roles");
    const { userId } = await ctx.params;
    const body = (await req.json().catch(() => ({}))) as { roleId?: string };
    if (!body.roleId) {
      return NextResponse.json({ error: "Role required" }, { status: 400 });
    }
    await updateMemberRole(actor, userId, body.roleId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed";
    const status = message === "Forbidden" || message.includes("impersonat") ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ userId: string }> },
) {
  try {
    const actor = await requireTeamPermission("team.roles");
    const { userId } = await ctx.params;
    await removeMember(actor, userId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed";
    const status = message === "Forbidden" || message.includes("impersonat") ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
