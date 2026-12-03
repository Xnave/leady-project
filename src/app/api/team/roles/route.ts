import { NextResponse } from "next/server";
import { createCustomRole } from "@/lib/team-roles";
import { listTeam, requireTeamPermission } from "@/lib/team";

export async function POST(req: Request) {
  try {
    const actor = await requireTeamPermission("team.roles");
    const body = (await req.json().catch(() => ({}))) as { name?: string; permissions?: unknown };
    const role = await createCustomRole(actor.tenantId, String(body.name ?? ""), body.permissions ?? []);
    const data = await listTeam(actor);
    return NextResponse.json({ role, roles: data.roles });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed";
    const status = message === "Forbidden" ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
