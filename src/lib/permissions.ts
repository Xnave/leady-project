import { cache } from "react";
import { prisma } from "@/lib/db";
import type { TenantRole } from "@/lib/org-roles";

/** Screens in the sidebar. A role without the key does not see that screen. */
export const SCREEN_KEYS = [
  "home",
  "inbox",
  "leads",
  "clients",
  "agent",
  "campaigns",
  "setup",
  "channels",
  "team",
  "digest",
  "documents",
] as const;

/** Mutations. Viewing a screen does not grant these. */
export const ACTION_KEYS = [
  "crm.reply",
  "crm.decide",
  "channels.manage",
  "team.invite",
  "team.roles",
  "campaigns.send",
  "documents.request",
  "agent.edit",
] as const;

export type ScreenKey = (typeof SCREEN_KEYS)[number];
export type ActionKey = (typeof ACTION_KEYS)[number];
export type PermissionKey = ScreenKey | ActionKey;

export const ALL_PERMISSIONS: PermissionKey[] = [...SCREEN_KEYS, ...ACTION_KEYS];

const MEMBER_PERMISSIONS: PermissionKey[] = [
  "home",
  "inbox",
  "leads",
  "clients",
  "crm.reply",
  "crm.decide",
];

export const BUILTIN_ROLE_KEYS = ["owner", "admin", "member"] as const;
export type BuiltinRoleKey = (typeof BUILTIN_ROLE_KEYS)[number];

export function isBuiltinRoleKey(value: string): value is BuiltinRoleKey {
  return (BUILTIN_ROLE_KEYS as readonly string[]).includes(value);
}

export function isPermissionKey(value: string): value is PermissionKey {
  return (ALL_PERMISSIONS as readonly string[]).includes(value);
}

export function permissionsForBuiltin(key: BuiltinRoleKey): PermissionKey[] {
  if (key === "member") return [...MEMBER_PERMISSIONS];
  return [...ALL_PERMISSIONS];
}

export function sanitizePermissions(raw: unknown): PermissionKey[] {
  if (!Array.isArray(raw)) return [];
  const picked = raw.filter((item): item is PermissionKey => typeof item === "string" && isPermissionKey(item));
  return [...new Set(picked)];
}

export type RoleRecord = {
  id: string;
  key: string;
  name: string;
  builtIn: BuiltinRoleKey | null;
  permissions: PermissionKey[];
};

function asRole(row: { id: string; key: string; name: string; permissions: unknown }): RoleRecord {
  const builtIn = isBuiltinRoleKey(row.key) ? row.key : null;
  const stored = sanitizePermissions(row.permissions);
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    builtIn,
    permissions: row.key === "owner" ? permissionsForBuiltin("owner") : stored,
  };
}

/** Creates the three built-in roles when this tenant does not have them yet. */
export async function ensureBuiltinRoles(tenantId: string): Promise<RoleRecord[]> {
  const existing = await prisma.tenantRole.findMany({ where: { tenantId } });
  const have = new Set(existing.map((row) => row.key));
  const missing = BUILTIN_ROLE_KEYS.filter((key) => !have.has(key));
  if (missing.length) {
    await prisma.tenantRole.createMany({
      data: missing.map((key) => ({
        tenantId,
        key,
        permissions: permissionsForBuiltin(key),
      })),
    });
  }
  const rows = missing.length
    ? await prisma.tenantRole.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } })
    : existing;
  return rows.map(asRole);
}

export const loadTenantRoles = cache(async (tenantId: string): Promise<RoleRecord[]> => {
  return ensureBuiltinRoles(tenantId);
});

/**
 * Permissions for this person. Owner and a missing assignment use the built-in
 * set. An assignment uses that role, including an edited admin or member role.
 */
export async function permissionsForUser(
  tenantId: string,
  userId: string,
  builtIn: TenantRole,
): Promise<Set<PermissionKey>> {
  if (builtIn === "owner") return new Set(permissionsForBuiltin("owner"));
  const roles = await loadTenantRoles(tenantId);
  const assignment = userId
    ? await prisma.tenantMemberRole.findFirst({
        where: { tenantId, clerkUserId: userId },
        select: { roleId: true },
      })
    : null;
  const role = assignment
    ? roles.find((item) => item.id === assignment.roleId)
    : roles.find((item) => item.key === builtIn);
  return new Set(role?.permissions ?? permissionsForBuiltin(builtIn === "admin" ? "admin" : "member"));
}

export function roleGrantsTeamAdmin(permissions: Iterable<string>): boolean {
  const granted = new Set(permissions);
  return granted.has("team.invite") || granted.has("team.roles");
}
