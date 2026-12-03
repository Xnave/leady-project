import { EnsureActiveOrg } from "@/components/EnsureActiveOrg";
import { RolePreviewBar } from "@/components/RolePreviewBar";
import { SidebarNav } from "@/components/SidebarNav";
import { TopBar } from "@/components/shell/TopBar";
import { adminBypass, impersonatedTenantId, isAdminSession } from "@/lib/admin";
import { isClerkConfigured } from "@/lib/clerk";
import { getUiLang, getUiTheme } from "@/lib/cookies";
import { getNavCounts } from "@/lib/nav-counts";
import { hasClientsScreen } from "@/lib/documents/clients-nav";
import { loadPlanUsage, type PlanUsage } from "@/lib/plan-usage";
import { getTenantShell, requireTenantId } from "@/lib/tenant";
import { activeRolePreview, visibleScreenKeys } from "@/lib/tenant-role";
import { uiCopy } from "@/lib/ui";

function rolePreviewLabel(role: { name: string; key: string }, ui: ReturnType<typeof uiCopy>): string {
  const named = role.name.trim();
  if (named) return named;
  if (role.key === "owner") return ui.team.roleOwner;
  if (role.key === "admin") return ui.team.roleAdmin;
  if (role.key === "member") return ui.team.roleMember;
  return role.key;
}

export async function AppShell({ children }: { children: React.ReactNode }) {
  const lang = await getUiLang();
  const theme = await getUiTheme();
  const ui = uiCopy(lang);
  const admin = await isAdminSession();
  const actingId = await impersonatedTenantId();
  const clerkOn = isClerkConfigured();

  let counts = null;
  let tenantName: string | null = null;
  let screens: string[] | null = null;
  let clientsConnected = false;
  let planUsage: PlanUsage | null = null;
  let previewLabel: string | null = null;
  try {
    const tenantId = await requireTenantId();
    const [nav, shell, keys, clients, usage, preview] = await Promise.all([
      getNavCounts(tenantId),
      getTenantShell(tenantId),
      visibleScreenKeys(),
      hasClientsScreen(tenantId),
      loadPlanUsage(tenantId),
      activeRolePreview(),
    ]);
    counts = nav;
    tenantName = shell?.name ?? null;
    screens = actingId ? keys.filter((key) => key !== "team") : keys;
    clientsConnected = clients;
    planUsage = usage;
    previewLabel = preview ? rolePreviewLabel(preview, ui) : null;
  } catch {
    counts = null;
  }

  return (
    <div className="app-shell">
      {clerkOn && !adminBypass() && !actingId ? <EnsureActiveOrg isPlatformAdmin={admin} /> : null}
      <SidebarNav
        ui={ui}
        admin={admin}
        counts={counts}
        screens={screens}
        clientsConnected={clientsConnected}
        showAccount={clerkOn}
        planUsage={planUsage}
      />
      <div className="app-main">
        <TopBar
          ui={ui}
          lang={lang}
          theme={theme}
          tenantName={tenantName}
          isActing={Boolean(actingId)}
        />
        {previewLabel ? (
          <RolePreviewBar viewing={ui.team.viewingAs.replace("{role}", previewLabel)} exitLabel={ui.team.exitPreview} />
        ) : null}
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
