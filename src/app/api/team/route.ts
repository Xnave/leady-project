import { NextResponse } from "next/server";
import { permissionsForUser } from "@/lib/permissions";
import { listTeam, requireTeamPermission, maybeBackfillOwnerClerkUserId } from "@/lib/team";

export async function GET() {
  try {
    const actor = await requireTeamPermission("team");
    await maybeBackfillOwnerClerkUserId(actor.tenantId, actor.userId, actor.email);
    const data = await listTeam(actor);
    const granted = actor.role === "owner"
      ? null
      : await permissionsForUser(actor.tenantId, actor.userId, actor.role);
    const can = (key: "team.invite" | "team.roles") => actor.role === "owner" || Boolean(granted?.has(key));
    return NextResponse.json({
      ...data,
      actorUserId: actor.userId,
      actorRole: actor.role,
      canInvite: can("team.invite"),
      canEditRoles: can("team.roles"),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Forbidden";
    const status = message === "Forbidden" || message.includes("impersonat") ? 403 : 401;
    return NextResponse.json({ error: message }, { status });
  }
}
