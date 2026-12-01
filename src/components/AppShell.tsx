import { EnsureActiveOrg } from "@/components/EnsureActiveOrg";
import { SidebarNav } from "@/components/SidebarNav";
import { TopBar } from "@/components/shell/TopBar";
import { campaignsEnabled } from "@/lib/campaigns/store";
import { adminBypass, impersonatedTenantId, isAdminSession } from "@/lib/admin";
import { isClerkConfigured } from "@/lib/clerk";
import { getUiLang, getUiTheme } from "@/lib/cookies";
import { getNavCounts } from "@/lib/nav-counts";
import { hasClientsScreen } from "@/lib/documents/clients-nav";
import { loadPlanUsage, type PlanUsage } from "@/lib/plan-usage";
import { canManageTeamNav } from "@/lib/team";
import { getTenantShell, requireTenantId } from "@/lib/tenant";
import { canManageTenant } from "@/lib/tenant-role";
import { uiCopy } from "@/lib/ui";

export async function AppShell({ children }: { children: React.ReactNode }) {
  const lang = await getUiLang();
  const theme = await getUiTheme();
  const ui = uiCopy(lang);
  const admin = await isAdminSession();
  const actingId = await impersonatedTenantId();
  const clerkOn = isClerkConfigured();

  let counts = null;
  let tenantName: string | null = null;
  let showTeam = false;
  let showSettings = false;
  let showClients = false;
  let showCampaigns = false;
  let planUsage: PlanUsage | null = null;
  try {
    const tenantId = await requireTenantId();
    const [nav, shell, team, manager, clients, campaigns, usage] = await Promise.all([
      getNavCounts(tenantId),
      getTenantShell(tenantId),
      canManageTeamNav(tenantId),
      canManageTenant(),
      hasClientsScreen(tenantId),
      campaignsEnabled(tenantId),
      loadPlanUsage(tenantId),
    ]);
    counts = nav;
    tenantName = shell?.name ?? null;
    showTeam = team;
    showSettings = manager;
    showClients = manager && clients;
    showCampaigns = manager && campaigns;
    planUsage = usage;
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
        showTeam={showTeam}
        showSettings={showSettings}
        showClients={showClients}
        showCampaigns={showCampaigns}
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
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
