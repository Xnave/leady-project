import { NextResponse } from "next/server";
import { deleteCustomRole, updateCustomRole } from "@/lib/team-roles";
import { listTeam, requireTeamPermission } from "@/lib/team";

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireTeamPermission("team.roles");
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => ({}))) as { name?: string; permissions?: unknown };
    await updateCustomRole(actor.tenantId, id, body);
    const data = await listTeam(actor);
    return NextResponse.json({ roles: data.roles });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed";
    const status = message === "Forbidden" ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireTeamPermission("team.roles");
    const { id } = await ctx.params;
    await deleteCustomRole(actor.tenantId, id);
    const data = await listTeam(actor);
    return NextResponse.json({ roles: data.roles });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed";
    const status = message === "Forbidden" ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
