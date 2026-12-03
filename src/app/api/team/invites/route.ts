import { NextResponse } from "next/server";
import { inviteTeamMember, requireTeamPermission } from "@/lib/team";

export async function POST(req: Request) {
  try {
    const actor = await requireTeamPermission("team.invite");
    const body = (await req.json().catch(() => ({}))) as { email?: string; roleId?: string };
    const email = String(body.email ?? "").trim();
    const roleId = String(body.roleId ?? "");
    if (!email) return NextResponse.json({ error: "Email required" }, { status: 400 });
    if (!roleId) return NextResponse.json({ error: "Role required" }, { status: 400 });
    const result = await inviteTeamMember(actor, email, roleId);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed";
    const status = message === "Forbidden" ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
