import { cache } from "react";
import { clerkClient } from "@clerk/nextjs/server";
import { adminBypass, impersonatedTenantId, isAdminSession, primaryEmailFromClerkUser } from "@/lib/admin";
import { getClerkAuth, getClerkUser } from "@/lib/clerk-auth";
import { isClerkCustomDomainInviteError, clerkErrorMessage } from "@/lib/clerk-errors";
import { prisma } from "@/lib/db";
import {
  type InviteRole,
  type TenantRole,
  CLERK_ROLE_ADMIN,
  inviteRoleFromClerk,
  isInviteRole,
  normalizeEmail,
} from "@/lib/org-roles";
import { loadTenantRoles, roleGrantsTeamAdmin, sanitizePermissions, type PermissionKey, type RoleRecord } from "@/lib/permissions";
import { appOrigin } from "@/lib/request-url";
import { getTenantShell, requireTenantId } from "@/lib/tenant";

export type TeamActor = {
  tenantId: string;
  clerkOrgId: string;
  userId: string;
  email: string | null;
  role: TenantRole;
};

function isOwnerOfTenant(
  tenant: { ownerEmail: string; ownerClerkUserId: string | null },
  userId: string,
  email: string | null,
): boolean {
  if (tenant.ownerClerkUserId && tenant.ownerClerkUserId === userId) return true;
  if (email && tenant.ownerEmail && normalizeEmail(email) === normalizeEmail(tenant.ownerEmail)) {
    return true;
  }
  return false;
}

/** Who may change or remove a teammate. Nobody touches themselves or the owner. Only the owner touches an admin. */
export function canManageMember(
  actorRole: TenantRole,
  target: { isSelf: boolean; isOwner: boolean; isAdmin: boolean },
): boolean {
  if (target.isSelf || target.isOwner) return false;
  if (target.isAdmin && actorRole !== "owner") return false;
  return true;
}

const DEV_TEAM_MOCKS = [
  { userId: "mock_noa", name: "נועה לוי", email: "noa.levi@example.com", roleKey: "admin" },
  { userId: "mock_daniel", name: "דניאל כהן", email: "daniel.cohen@example.com", roleKey: "member" },
  { userId: "mock_maya", name: "מאיה שחר", email: "maya.shahar@example.com", roleKey: "member" },
] as const;

const DEV_TEAM_INVITE = { email: "yossi.almog@example.com", roleKey: "member" as const };

function isLocalOrg(clerkOrgId: string): boolean {
  return clerkOrgId.startsWith("local-") || clerkOrgId === "dev-org";
}

function devTeamProfile(userId: string): { name: string; email: string } | null {
  const person = DEV_TEAM_MOCKS.find((item) => item.userId === userId);
  return person ? { name: person.name, email: person.email } : null;
}

/** Sample people for the local org, so the team screen can be tried without Clerk. */
async function ensureDevTeamMocks(tenantId: string): Promise<void> {
  const existing = await prisma.tenantMemberRole.count({
    where: { tenantId, clerkUserId: { startsWith: "mock_" } },
  });
  if (existing > 0) return;
  const roles = await loadTenantRoles(tenantId);
  for (const person of DEV_TEAM_MOCKS) {
    const role = roles.find((item) => item.key === person.roleKey);
    if (!role) continue;
    await prisma.tenantMemberRole.create({
      data: { tenantId, clerkUserId: person.userId, roleId: role.id },
    });
  }
  const member = roles.find((item) => item.key === "member");
  if (!member) return;
  await prisma.teamPendingInvite.upsert({
    where: { tenantId_email: { tenantId, email: DEV_TEAM_INVITE.email } },
    create: { tenantId, email: DEV_TEAM_INVITE.email, role: "member", roleId: member.id },
    update: {},
  });
}

export async function resolveTenantRole(
  tenant: { ownerEmail: string; ownerClerkUserId: string | null },
  userId: string,
  email: string | null,
  clerkOrgRole: string | null | undefined,
): Promise<TenantRole> {
  if (isOwnerOfTenant(tenant, userId, email)) return "owner";
  const invite = inviteRoleFromClerk(clerkOrgRole);
  return invite === "admin" ? "admin" : "member";
}

/**
 * Whether the sidebar should show Team settings. Prefer auth + tenant shell over
 * full `requireTeamActor()` (avoids `currentUser()` when org:admin / ownerClerkUserId suffice).
 * Impersonation hides Team (same as AppShell before).
 */
export const canManageTeamNav = cache(async (tenantId: string): Promise<boolean> => {
  if (adminBypass()) return true;
  if (await impersonatedTenantId()) return false;

  const { orgId, userId, orgRole } = await getClerkAuth();
  if (!userId || !orgId) return false;
  if (inviteRoleFromClerk(orgRole) === "admin") return true;

  const shell = await getTenantShell(tenantId);
  if (!shell) return false;
  if (shell.ownerClerkUserId && shell.ownerClerkUserId === userId) return true;

  // Owner matched only by email (before ownerClerkUserId backfill).
  const user = await getClerkUser();
  const email = await primaryEmailFromClerkUser(user);
  return Boolean(email && shell.ownerEmail && normalizeEmail(email) === normalizeEmail(shell.ownerEmail));
});

/** CRM staff in the active org (or platform admin impersonating / bypass). */
export async function requireTeamActor(): Promise<TeamActor> {
  if (adminBypass()) {
    const tenantId = await requireTenantId();
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    return {
      tenantId,
      clerkOrgId: tenant.clerkOrgId,
      userId: "dev-bypass",
      email: null,
      role: "owner",
    };
  }

  // Platform admin impersonating: treat as owner for CRM, but team APIs should block mutations.
  if (await isAdminSession()) {
    const { impersonatedTenantId } = await import("@/lib/admin");
    const acting = await impersonatedTenantId();
    if (acting) {
      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: acting } });
      const user = await getClerkUser();
      return {
        tenantId: tenant.id,
        clerkOrgId: tenant.clerkOrgId,
        userId: user?.id ?? "platform-admin",
        email: await primaryEmailFromClerkUser(user),
        role: "owner",
      };
    }
  }

  const { orgId, userId, orgRole } = await getClerkAuth();
  if (!userId || !orgId) throw new Error("Select a Clerk organization");
  const tenant = await prisma.tenant.findUnique({ where: { clerkOrgId: orgId } });
  if (!tenant) throw new Error("No Zapidly tenant for this organization");
  const user = await getClerkUser();
  const email = await primaryEmailFromClerkUser(user);
  const role = await resolveTenantRole(tenant, userId, email, orgRole);
  return { tenantId: tenant.id, clerkOrgId: tenant.clerkOrgId, userId, email, role };
}

export async function requireTeamManager(): Promise<TeamActor> {
  return requireTeamPermission("team.invite");
}

/** The assigned role must include the permission. A role preview narrows an owner or admin. */
export async function requireTeamPermission(permission: PermissionKey): Promise<TeamActor> {
  const actor = await requireTeamActor();
  const { effectivePermissions } = await import("@/lib/tenant-role");
  const granted = await effectivePermissions({
    tenantId: actor.tenantId,
    role: actor.role,
    platformAdmin: false,
    userId: actor.userId,
  });
  if (!granted.has(permission)) throw new Error("Forbidden");
  return actor;
}

export async function maybeBackfillOwnerClerkUserId(
  tenantId: string,
  userId: string,
  email: string | null,
): Promise<void> {
  if (!email) return;
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant || tenant.ownerClerkUserId) return;
  if (normalizeEmail(email) !== normalizeEmail(tenant.ownerEmail)) return;
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { ownerClerkUserId: userId },
  });
}

export type TeamMemberRow = {
  id: string;
  userId: string;
  email: string | null;
  name: string | null;
  /** Coarse role used for owner protection. */
  role: TenantRole;
  roleId: string;
  roleName: string;
};

export type TeamInviteRow = {
  id: string;
  email: string;
  role: InviteRole;
  roleId: string;
  roleName: string;
  status: string;
  createdAt: number;
};

function namedRole(roles: RoleRecord[], roleId: string, fallbackKey: TenantRole): { roleId: string; roleName: string } {
  const match = roles.find((role) => role.id === roleId) ?? roles.find((role) => role.key === fallbackKey);
  return { roleId: match?.id ?? "", roleName: match?.name || match?.key || fallbackKey };
}

export async function listTeam(actor: TeamActor): Promise<{
  members: TeamMemberRow[];
  invites: TeamInviteRow[];
  ownerEmail: string;
  roles: RoleRecord[];
}> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
  const roles = await loadTenantRoles(actor.tenantId);
  const assignments = await prisma.tenantMemberRole.findMany({
    where: { tenantId: actor.tenantId },
    select: { clerkUserId: true, roleId: true },
  });
  const assignedRole = (userId: string, fallback: TenantRole) => {
    const row = assignments.find((item) => item.clerkUserId === userId);
    return namedRole(roles, row?.roleId ?? "", fallback);
  };
  if (isLocalOrg(tenant.clerkOrgId)) {
    await ensureDevTeamMocks(actor.tenantId);
    const localAssignments = await prisma.tenantMemberRole.findMany({
      where: { tenantId: actor.tenantId },
      select: { clerkUserId: true, roleId: true },
    });
    const pending = await prisma.teamPendingInvite.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { createdAt: "desc" },
    });
    const ownerRole = roles.find((role) => role.key === "owner");
    const ownerEmail = tenant.ownerEmail.trim();
    const mockMembers: TeamMemberRow[] = localAssignments
      .filter((row) => row.clerkUserId.startsWith("mock_"))
      .map((row) => {
        const profile = devTeamProfile(row.clerkUserId);
        const named = namedRole(roles, row.roleId, "member");
        const assigned = roles.find((item) => item.id === named.roleId);
        const access = assigned && roleGrantsTeamAdmin(assigned.permissions) ? "admin" as const : "member" as const;
        return {
          id: row.clerkUserId,
          userId: row.clerkUserId,
          email: profile?.email ?? null,
          name: profile?.name ?? row.clerkUserId,
          role: access,
          ...named,
        };
      })
      .sort((a, b) => {
        const ai = DEV_TEAM_MOCKS.findIndex((person) => person.userId === a.userId);
        const bi = DEV_TEAM_MOCKS.findIndex((person) => person.userId === b.userId);
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      });
    return {
      members: [
        {
          id: tenant.ownerClerkUserId || "owner",
          userId: tenant.ownerClerkUserId || "owner",
          email: ownerEmail || "owner@example.com",
          name: ownerEmail || null,
          role: "owner" as const,
          roleId: ownerRole?.id ?? "",
          roleName: ownerRole?.name || "owner",
        },
        ...mockMembers,
      ],
      invites: pending
        .filter((p) => isInviteRole(p.role))
        .map((p) => ({
          id: `local:${p.id}`,
          email: p.email,
          role: p.role as InviteRole,
          ...namedRole(roles, p.roleId, p.role as InviteRole),
          status: "pending_signin",
          createdAt: p.createdAt.getTime(),
        })),
      ownerEmail: tenant.ownerEmail,
      roles,
    };
  }

  const client = await clerkClient();
  const [memberships, invitations, pending] = await Promise.all([
    client.organizations.getOrganizationMembershipList({
      organizationId: actor.clerkOrgId,
      limit: 100,
    }),
    client.organizations.getOrganizationInvitationList({
      organizationId: actor.clerkOrgId,
      limit: 100,
      status: ["pending"],
    }),
    prisma.teamPendingInvite.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const members: TeamMemberRow[] = memberships.data.map((m) => {
    const userId = m.publicUserData?.userId ?? m.id;
    const email = m.publicUserData?.identifier ?? null;
    const name = [m.publicUserData?.firstName, m.publicUserData?.lastName].filter(Boolean).join(" ") || null;
    const role = isOwnerOfTenant(tenant, userId, email)
      ? ("owner" as const)
      : inviteRoleFromClerk(m.role) === "admin"
        ? ("admin" as const)
        : ("member" as const);
    return { id: m.id, userId, email, name, role, ...assignedRole(userId, role) };
  });

  const pendingByEmail = new Map(pending.map((row) => [normalizeEmail(row.email), row]));
  const clerkInvites: TeamInviteRow[] = invitations.data.map((inv) => {
    const role = inviteRoleFromClerk(inv.role);
    const stored = pendingByEmail.get(normalizeEmail(inv.emailAddress));
    return {
      id: inv.id,
      email: inv.emailAddress,
      role,
      ...namedRole(roles, stored?.roleId ?? "", role),
      status: inv.status ?? "pending",
      createdAt: inv.createdAt,
    };
  });

  const localInvites: TeamInviteRow[] = pending
    .filter((p) => isInviteRole(p.role))
    .map((p) => ({
      id: `local:${p.id}`,
      email: p.email,
      role: p.role as InviteRole,
      ...namedRole(roles, p.roleId, p.role as InviteRole),
      status: "pending_signin",
      createdAt: p.createdAt.getTime(),
    }));

  const seen = new Set(clerkInvites.map((i) => normalizeEmail(i.email)));
  const invites = [
    ...clerkInvites,
    ...localInvites.filter((i) => !seen.has(normalizeEmail(i.email))),
  ];

  return { members, invites, ownerEmail: tenant.ownerEmail, roles };
}

export type InviteTeamResult = {
  mode: "member" | "invited" | "pending_signin";
};

async function memberIsTeamAdmin(tenantId: string, clerkUserId: string): Promise<boolean> {
  const assignment = await prisma.tenantMemberRole.findFirst({
    where: { tenantId, clerkUserId },
    select: { role: { select: { key: true, permissions: true } } },
  });
  if (!assignment) return false;
  if (assignment.role.key === "owner") return true;
  return roleGrantsTeamAdmin(sanitizePermissions(assignment.role.permissions));
}

async function rememberMemberRole(tenantId: string, clerkUserId: string, roleId: string): Promise<void> {
  await prisma.tenantMemberRole.upsert({
    where: { tenantId_clerkUserId: { tenantId, clerkUserId } },
    create: { tenantId, clerkUserId, roleId },
    update: { roleId },
  });
}

export async function inviteTeamMember(
  actor: TeamActor,
  emailRaw: string,
  roleId: string,
): Promise<InviteTeamResult> {
  const email = normalizeEmail(emailRaw);
  if (!email.includes("@")) throw new Error("Invalid email");
  const roles = await loadTenantRoles(actor.tenantId);
  const role = roles.find((item) => item.id === roleId);
  if (!role || role.key === "owner") throw new Error("Role must be admin or member");
  const clerkRole: InviteRole = roleGrantsTeamAdmin(role.permissions) ? "admin" : "member";
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
  if (normalizeEmail(tenant.ownerEmail) === email) {
    throw new Error("Cannot invite the tenant owner again");
  }
  if (isLocalOrg(tenant.clerkOrgId)) {
    await prisma.teamPendingInvite.upsert({
      where: { tenantId_email: { tenantId: actor.tenantId, email } },
      create: { tenantId: actor.tenantId, email, role: clerkRole, roleId: role.id },
      update: { role: clerkRole, roleId: role.id },
    });
    return { mode: "pending_signin" };
  }

  const client = await clerkClient();
  // Prefer add-if-exists; invitations require a custom domain on Clerk production.
  const existing = await client.users.getUserList({ emailAddress: [email], limit: 1 });
  const user = existing.data[0];
  if (user) {
    await client.organizations.createOrganizationMembership({
      organizationId: actor.clerkOrgId,
      userId: user.id,
      role: clerkRole === "admin" ? CLERK_ROLE_ADMIN : "org:member",
    });
    await rememberMemberRole(actor.tenantId, user.id, role.id);
    await prisma.teamPendingInvite.deleteMany({
      where: { tenantId: actor.tenantId, email },
    });
    return { mode: "member" };
  }
  await prisma.teamPendingInvite.upsert({
    where: { tenantId_email: { tenantId: actor.tenantId, email } },
    create: { tenantId: actor.tenantId, email, role: clerkRole, roleId: role.id },
    update: { role: clerkRole, roleId: role.id },
  });
  try {
    await client.organizations.createOrganizationInvitation({
      organizationId: actor.clerkOrgId,
      emailAddress: email,
      role: clerkRole === "admin" ? CLERK_ROLE_ADMIN : "org:member",
      redirectUrl: `${appOrigin()}/activating`,
      inviterUserId: actor.userId.startsWith("user_") ? actor.userId : undefined,
    });
    return { mode: "invited" };
  } catch (e) {
    if (!isClerkCustomDomainInviteError(e)) {
      throw new Error(clerkErrorMessage(e));
    }
    // Same as tenant owner: queue locally; claimPendingTeamInvites attaches on first sign-in.
    return { mode: "pending_signin" };
  }
}

export async function updateMemberRole(
  actor: TeamActor,
  targetUserId: string,
  roleId: string,
): Promise<void> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
  if (tenant.ownerClerkUserId === targetUserId) {
    throw new Error("Cannot change the tenant owner role");
  }
  const roles = await loadTenantRoles(actor.tenantId);
  const role = roles.find((item) => item.id === roleId);
  if (!role || role.key === "owner") throw new Error("Role must be admin or member");
  if (isLocalOrg(tenant.clerkOrgId)) {
    if (targetUserId === "owner" || targetUserId === tenant.ownerClerkUserId) {
      throw new Error("Cannot change the tenant owner role");
    }
    if (!canManageMember(actor.role, {
      isSelf: targetUserId === actor.userId,
      isOwner: false,
      isAdmin: await memberIsTeamAdmin(actor.tenantId, targetUserId),
    })) {
      throw new Error("Cannot change this member");
    }
    const assignment = await prisma.tenantMemberRole.findFirst({
      where: { tenantId: actor.tenantId, clerkUserId: targetUserId },
      select: { id: true },
    });
    if (!assignment) throw new Error("Member not found");
    await rememberMemberRole(actor.tenantId, targetUserId, role.id);
    return;
  }

  const client = await clerkClient();
  const memberships = await client.organizations.getOrganizationMembershipList({
    organizationId: actor.clerkOrgId,
    userId: [targetUserId],
    limit: 10,
  });
  const target = memberships.data[0];
  if (!target) throw new Error("Member not found");
  const targetEmail = target.publicUserData?.identifier ?? null;
  if (isOwnerOfTenant(tenant, targetUserId, targetEmail)) {
    throw new Error("Cannot change the tenant owner role");
  }
  const targetIsAdmin = inviteRoleFromClerk(target.role) === "admin" || await memberIsTeamAdmin(actor.tenantId, targetUserId);
  if (!canManageMember(actor.role, { isSelf: targetUserId === actor.userId, isOwner: false, isAdmin: targetIsAdmin })) {
    throw new Error("Cannot change this member");
  }

  const clerkRole: InviteRole = roleGrantsTeamAdmin(role.permissions) ? "admin" : "member";
  await client.organizations.updateOrganizationMembership({
    organizationId: actor.clerkOrgId,
    userId: targetUserId,
    role: clerkRole === "admin" ? CLERK_ROLE_ADMIN : "org:member",
  });
  await rememberMemberRole(actor.tenantId, targetUserId, role.id);
}

export async function removeMember(actor: TeamActor, targetUserId: string): Promise<void> {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
  if (tenant.ownerClerkUserId === targetUserId || targetUserId === "owner") {
    throw new Error("Cannot remove the tenant owner");
  }
  if (isLocalOrg(tenant.clerkOrgId)) {
    if (!canManageMember(actor.role, {
      isSelf: targetUserId === actor.userId,
      isOwner: false,
      isAdmin: await memberIsTeamAdmin(actor.tenantId, targetUserId),
    })) {
      throw new Error("Cannot remove this member");
    }
    const assignment = await prisma.tenantMemberRole.findFirst({
      where: { tenantId: actor.tenantId, clerkUserId: targetUserId },
      select: { id: true },
    });
    if (!assignment) throw new Error("Member not found");
    await prisma.tenantMemberRole.deleteMany({
      where: { tenantId: actor.tenantId, clerkUserId: targetUserId },
    });
    return;
  }

  const client = await clerkClient();
  const memberships = await client.organizations.getOrganizationMembershipList({
    organizationId: actor.clerkOrgId,
    userId: [targetUserId],
    limit: 10,
  });
  const target = memberships.data[0];
  if (!target) throw new Error("Member not found");
  const targetEmail = target.publicUserData?.identifier ?? null;
  if (isOwnerOfTenant(tenant, targetUserId, targetEmail)) {
    throw new Error("Cannot remove the tenant owner");
  }
  const targetIsAdmin = inviteRoleFromClerk(target.role) === "admin" || await memberIsTeamAdmin(actor.tenantId, targetUserId);
  if (!canManageMember(actor.role, { isSelf: targetUserId === actor.userId, isOwner: false, isAdmin: targetIsAdmin })) {
    throw new Error("Only the tenant owner can remove admins");
  }

  await client.organizations.deleteOrganizationMembership({
    organizationId: actor.clerkOrgId,
    userId: targetUserId,
  });
  await prisma.tenantMemberRole.deleteMany({
    where: { tenantId: actor.tenantId, clerkUserId: targetUserId },
  });
}

export async function revokeInvite(actor: TeamActor, invitationId: string): Promise<void> {
  if (invitationId.startsWith("local:")) {
    const id = invitationId.slice("local:".length);
    await prisma.teamPendingInvite.deleteMany({
      where: { id, tenantId: actor.tenantId },
    });
    return;
  }

  const client = await clerkClient();
  const inv = await client.organizations.getOrganizationInvitation({
    organizationId: actor.clerkOrgId,
    invitationId,
  });
  const invRole = inviteRoleFromClerk(inv.role);
  if (invRole === "admin" && actor.role !== "owner") {
    // Admins may revoke member invites only; also allow revoking invites they created as admin→admin? Plan: admin may revoke member invites only.
    throw new Error("Only the tenant owner can revoke admin invites");
  }

  await client.organizations.revokeOrganizationInvitation({
    organizationId: actor.clerkOrgId,
    invitationId,
    requestingUserId: actor.userId.startsWith("user_") ? actor.userId : undefined,
  });
}
