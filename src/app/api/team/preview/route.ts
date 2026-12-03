import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ALL_PERMISSIONS, loadTenantRoles, permissionsForUser } from "@/lib/permissions";
import { ROLE_PREVIEW_COOKIE } from "@/lib/role-preview";
import { requireTeamActor } from "@/lib/team";

export async function POST(req: Request) {
  try {
    const actor = await requireTeamActor();
    const real = actor.role === "owner"
      ? new Set(ALL_PERMISSIONS)
      : await permissionsForUser(actor.tenantId, actor.userId, actor.role);
    if (actor.role !== "owner" && actor.role !== "admin" && !real.has("team.roles")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = (await req.json().catch(() => ({}))) as { roleId?: unknown };
    const roleId = typeof body.roleId === "string" ? body.roleId.trim() : "";
    const jar = await cookies();
    if (!roleId) {
      jar.delete(ROLE_PREVIEW_COOKIE);
      return NextResponse.json({ ok: true });
    }

    const roles = await loadTenantRoles(actor.tenantId);
    if (!roles.some((role) => role.id === roleId)) {
      return NextResponse.json({ error: "Unknown role" }, { status: 404 });
    }
    jar.set(ROLE_PREVIEW_COOKIE, roleId, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 60 * 60 * 8,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Forbidden";
    const status = message === "Forbidden" || message.includes("impersonat") ? 403 : 401;
    return NextResponse.json({ error: message }, { status });
  }
}
