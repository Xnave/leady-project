import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { isAdminSession, primaryEmailFromClerkUser } from "@/lib/admin";
import { getClerkAuth, getClerkUser } from "@/lib/clerk-auth";
import type { TenantRole } from "@/lib/org-roles";
import { ALL_PERMISSIONS, loadTenantRoles, permissionsForUser, SCREEN_KEYS, type PermissionKey, type ScreenKey } from "@/lib/permissions";
import { permissionsUnderPreview, readRolePreviewId } from "@/lib/role-preview";
import { resolveTenantRole } from "@/lib/team";
import { getTenantShell, requireTenantId, requireTenantIdForPage } from "@/lib/tenant";

/**
 * Permission matrix (who may call what):
 * - member:  CRM work - leads, notes, stages, staff messages, HITL, requests, demo chat, digest.
 * - manager (tenant owner or admin): + channels, onboarding/setup, team.
 * - platform: platform staff only (PLATFORM_ADMIN_EMAILS, incl. acting as a tenant) -
 *   raw agent flow/policy (`/api/ops/*`) and capability-instance edits.
 */
export type TenantAccessLevel = "member" | "manager" | "platform";

export type TenantAccess = {
  tenantId: string;
  role: TenantRole;
  platformAdmin: boolean;
  userId: string | null;
};

export class TenantRoleForbidden extends Error {
  constructor() {
    super("Forbidden");
    this.name = "TenantRoleForbidden";
  }
}

export function hasTenantAccess(
  access: Pick<TenantAccess, "role" | "platformAdmin">,
  level: TenantAccessLevel,
): boolean {
  if (access.platformAdmin) return true;
  if (level === "platform") return false;
  if (level === "manager") return access.role === "owner" || access.role === "admin";
  return true;
}

/** Tenant plus the caller's role in it. Platform admins resolve as owner. */
export async function resolveTenantAccess(): Promise<TenantAccess> {
  const tenantId = await requireTenantId();
  const { userId, orgRole } = await getClerkAuth();
  if (await isAdminSession()) return { tenantId, role: "owner", platformAdmin: true, userId };

  if (!userId) throw new Error("Sign in required");
  const tenant = await getTenantShell(tenantId);
  if (!tenant) throw new Error("Unknown tenant");
  const email = await primaryEmailFromClerkUser(await getClerkUser());
  const role = await resolveTenantRole(tenant, userId, email, orgRole);
  return { tenantId, role, platformAdmin: false, userId };
}

/** Like requireTenantId, but throws TenantRoleForbidden below `level`. */
export async function requireTenantRole(level: TenantAccessLevel): Promise<TenantAccess> {
  const access = await resolveTenantAccess();
  if (!hasTenantAccess(access, level)) throw new TenantRoleForbidden();
  return access;
}

/**
 * Route gate: the caller's access, or a 403 response to return as-is.
 *   const access = await tenantRoleOr403("manager");
 *   if (access instanceof Response) return access;
 */
export async function tenantRoleOr403(level: TenantAccessLevel): Promise<TenantAccess | NextResponse> {
  try {
    return await requireTenantRole(level);
  } catch (e) {
    if (e instanceof TenantRoleForbidden) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    throw e;
  }
}

/** Page guard: the usual sign-in/activation redirects, then home if the role is too low. */
export async function requireTenantRoleForPage(level: TenantAccessLevel): Promise<TenantAccess> {
  await requireTenantIdForPage();
  const access = await resolveTenantAccess();
  if (!hasTenantAccess(access, level)) redirect("/");
  return access;
}

/** Nav/UI flag: the tenant owner (platform admins resolve as owner). Never throws. */
export async function isTenantOwner(): Promise<boolean> {
  try {
    return (await resolveTenantAccess()).role === "owner";
  } catch {
    return false;
  }
}

async function realPermissions(access: TenantAccess): Promise<Set<PermissionKey>> {
  if (access.platformAdmin || access.role === "owner") return new Set(ALL_PERMISSIONS);
  return permissionsForUser(access.tenantId, access.userId ?? "", access.role);
}

function mayPreviewRole(access: TenantAccess, real: ReadonlySet<PermissionKey>): boolean {
  return access.platformAdmin || access.role === "owner" || access.role === "admin" || real.has("team.roles");
}

/** Real access, narrowed when an admin or owner is checking another role. */
export async function effectivePermissions(access: TenantAccess): Promise<Set<PermissionKey>> {
  const real = await realPermissions(access);
  const previewId = await readRolePreviewId();
  if (!previewId || !mayPreviewRole(access, real)) return real;
  const roles = await loadTenantRoles(access.tenantId);
  const role = roles.find((item) => item.id === previewId);
  if (!role) return real;
  return permissionsUnderPreview(real, role.permissions);
}

export async function activeRolePreview(): Promise<{ id: string; name: string; key: string } | null> {
  try {
    const access = await resolveTenantAccess();
    const real = await realPermissions(access);
    const previewId = await readRolePreviewId();
    if (!previewId || !mayPreviewRole(access, real)) return null;
    const roles = await loadTenantRoles(access.tenantId);
    const role = roles.find((item) => item.id === previewId);
    if (!role) return null;
    return { id: role.id, name: role.name, key: role.key };
  } catch {
    return null;
  }
}

/** True when this person may do `permission`. A role preview narrows owner and admin access. */
export async function actorHasPermission(permission: PermissionKey): Promise<boolean> {
  try {
    const access = await resolveTenantAccess();
    const granted = await effectivePermissions(access);
    return granted.has(permission);
  } catch {
    return false;
  }
}

export async function tenantPermissionOr403(
  permission: PermissionKey,
): Promise<TenantAccess | NextResponse> {
  try {
    const access = await requireTenantRole("member");
    const granted = await effectivePermissions(access);
    if (!granted.has(permission)) throw new TenantRoleForbidden();
    return access;
  } catch (e) {
    if (e instanceof TenantRoleForbidden) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    throw e;
  }
}

export async function requirePermissionForPage(permission: PermissionKey): Promise<TenantAccess> {
  await requireTenantIdForPage();
  const access = await resolveTenantAccess();
  const granted = await effectivePermissions(access);
  if (!granted.has(permission)) redirect("/");
  return access;
}

/** Nav/UI flag; never throws. */
/** Screens this person may open. Owner and platform admin get every screen. */
export async function visibleScreenKeys(): Promise<ScreenKey[]> {
  const access = await resolveTenantAccess();
  const granted = await effectivePermissions(access);
  return SCREEN_KEYS.filter((key) => granted.has(key));
}

export async function canManageTenant(): Promise<boolean> {
  try {
    return hasTenantAccess(await resolveTenantAccess(), "manager");
  } catch {
    return false;
  }
}
