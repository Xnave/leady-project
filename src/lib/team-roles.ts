import { prisma } from "@/lib/db";
import {
  ensureBuiltinRoles,
  isBuiltinRoleKey,
  sanitizePermissions,
  type RoleRecord,
} from "@/lib/permissions";

export async function createCustomRole(
  tenantId: string,
  name: string,
  permissions: unknown,
): Promise<RoleRecord> {
  const label = name.trim();
  if (!label) throw new Error("Name required");
  await ensureBuiltinRoles(tenantId);
  const row = await prisma.tenantRole.create({
    data: {
      tenantId,
      key: `c_${crypto.randomUUID().slice(0, 12)}`,
      name: label.slice(0, 80),
      permissions: sanitizePermissions(permissions),
    },
  });
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    builtIn: null,
    permissions: sanitizePermissions(row.permissions),
  };
}

export async function updateCustomRole(
  tenantId: string,
  roleId: string,
  input: { name?: string; permissions?: unknown },
): Promise<RoleRecord> {
  const row = await prisma.tenantRole.findFirst({ where: { id: roleId, tenantId } });
  if (!row) throw new Error("Role not found");
  if (row.key === "owner") throw new Error("The owner role is locked");
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : row.name;
  const permissions = input.permissions === undefined ? sanitizePermissions(row.permissions) : sanitizePermissions(input.permissions);
  const saved = await prisma.tenantRole.update({
    where: { id: row.id },
    data: { name, permissions },
  });
  return {
    id: saved.id,
    key: saved.key,
    name: saved.name,
    builtIn: isBuiltinRoleKey(saved.key) ? saved.key : null,
    permissions: saved.key === "owner" ? sanitizePermissions(saved.permissions) : sanitizePermissions(saved.permissions),
  };
}

export async function deleteCustomRole(tenantId: string, roleId: string): Promise<void> {
  const row = await prisma.tenantRole.findFirst({ where: { id: roleId, tenantId } });
  if (!row) throw new Error("Role not found");
  if (isBuiltinRoleKey(row.key)) throw new Error("A built-in role cannot be deleted");
  const [assigned, invited] = await Promise.all([
    prisma.tenantMemberRole.count({ where: { tenantId, roleId: row.id } }),
    prisma.teamPendingInvite.count({ where: { tenantId, roleId: row.id } }),
  ]);
  if (assigned + invited > 0) throw new Error("Role is in use");
  await prisma.tenantRole.delete({ where: { id: row.id } });
}
