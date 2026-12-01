"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { AccountMenu } from "@/components/AccountMenu";
import { BrandMark } from "@/components/BrandMark";
import { PlanMeter } from "@/components/shell/PlanMeter";
import type { NavCounts } from "@/lib/nav-counts";
import type { PlanUsage } from "@/lib/plan-usage";
import type { UiCopy, UiLang, UiTheme } from "@/lib/ui";

type NavKey = keyof UiCopy["nav"];
type NavGroupId = "workspace" | "automation" | "manage";

const OWNER_ITEMS: { href: string; key: NavKey; countKey?: keyof NavCounts; group: NavGroupId }[] = [
  { href: "/", key: "home", group: "workspace" },
  { href: "/leads", key: "leads", countKey: "leads", group: "workspace" },
  { href: "/clients", key: "clients", countKey: "clients", group: "workspace" },
  { href: "/settings/agent", key: "agent", group: "automation" },
  { href: "/campaigns", key: "campaigns", group: "automation" },
  { href: "/onboard", key: "setup", group: "manage" },
  { href: "/channels", key: "channels", group: "manage" },
  { href: "/settings/team", key: "team", group: "manage" },
  { href: "/settings/digest", key: "digest", group: "manage" },
  { href: "/settings/documents", key: "documents", group: "manage" },
];

const STAFF_ITEMS: { href: string; key: NavKey; adminOnly?: boolean }[] = [
  { href: "/admin", key: "admin", adminOnly: true },
];

const GROUP_ORDER: NavGroupId[] = ["workspace", "automation", "manage"];

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ICONS: Partial<Record<NavKey, ReactNode>> = {
  home: <Icon d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" />,
  leads: <Icon d="M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M5 20a7 7 0 0 1 14 0" />,
  setup: <Icon d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a7.7 7.7 0 0 0 .1-2l2-1.5-2-3.4-2.4.5a8 8 0 0 0-1.7-1L15 5h-4l-.4 2.6a8 8 0 0 0-1.7 1L6.5 8.1l-2 3.4 2 1.5a7.7 7.7 0 0 0 .1 2l-2 1.5 2 3.4 2.4-.5a8 8 0 0 0 1.7 1L11 21h4l.4-2.6a8 8 0 0 0 1.7-1l2.4.5 2-3.4z" />,
  channels: (
    <Icon d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.6a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.5-1.2a2 2 0 0 1 2.1-.4c.9.3 1.8.5 2.7.7A2 2 0 0 1 22 16.9z" />
  ),
  chat: <Icon d="M5 6h14v9H8l-3 4z" />,
  ops: <Icon d="M4 6h16M4 12h10M4 18h7" />,
  admin: <Icon d="M12 3 4 7v5c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V7z" />,
  team: <Icon d="M16 11a3 3 0 1 0-2-5.2M8 11a3 3 0 1 0-2-5.2M4 20a6 6 0 0 1 8 0M12 20a6 6 0 0 1 8 0" />,
  digest: <Icon d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5" />,
  clients: <Icon d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20a6 6 0 0 1 12 0M16 4h5M16 8h5M17 12h4" />,
  agent: <Icon d="M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8M4 21a8 8 0 0 1 16 0M18 3l1.5 1.5M20 7h1.5" />,
  campaigns: <Icon d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1M15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12" />,
  documents: <Icon d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" />,
};

const THEME_OPTIONS: { id: UiTheme; key: "system" | "light" | "dark" | "warm"; icon: ReactNode }[] = [
  {
    id: "system",
    key: "system",
    icon: <Icon d="M3 5h18v11H3zM8 20h8M12 16v4" />,
  },
  {
    id: "light",
    key: "light",
    icon: (
      <Icon d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    ),
  },
  {
    id: "dark",
    key: "dark",
    icon: <Icon d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" />,
  },
  {
    id: "warm",
    key: "warm",
    icon: (
      <Icon d="M17 8.5A5.5 5.5 0 0 0 8.8 6.1 4.5 4.5 0 0 0 6 14.5h10.5a3.5 3.5 0 0 0 .5-7z" />
    ),
  },
];

function tenantInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Z";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function SidebarNav({
  ui,
  admin,
  counts,
  tenantName,
  lang,
  theme,
  showTeam = false,
  showSettings = false,
  showClients = false,
  showCampaigns = false,
  showAccount = false,
  planUsage = null,
}: {
  ui: UiCopy;
  admin: boolean;
  counts: NavCounts | null;
  tenantName?: string | null;
  lang: UiLang;
  theme: UiTheme;
  showTeam?: boolean;
  /** Setup + Channels: tenant owner/admin or platform admin. */
  showSettings?: boolean;
  /** A CRM is connected for this tenant and the user is owner/admin. */
  showClients?: boolean;
  /** Client campaigns add-on is on and the user is owner/admin. */
  showCampaigns?: boolean;
  showAccount?: boolean;
  planUsage?: PlanUsage | null;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  function isActive(href: string) {
    if (href === "/") return pathname === "/";
    return pathname.startsWith(href);
  }

  const ownerItems = OWNER_ITEMS.filter((item) => {
    if (item.key === "team") return showTeam;
    if (item.key === "setup" || item.key === "channels") return showSettings;
    if (item.key === "clients") return showClients;
    if (item.key === "campaigns") return showCampaigns;
    return true;
  });
  const staffItems = STAFF_ITEMS.filter((item) => !item.adminOnly || admin);

  function renderItem(item: (typeof OWNER_ITEMS)[number] | (typeof STAFF_ITEMS)[number]) {
    const count = "countKey" in item && item.countKey && counts ? counts[item.countKey] : 0;
    return (
      <Link
        key={item.href}
        href={item.href}
        className={`nav-item${isActive(item.href) ? " active" : ""}`}
        onClick={() => setOpen(false)}
      >
        <span className="nav-item-label">
          {ICONS[item.key]}
          <span>{ui.nav[item.key]}</span>
        </span>
        {count > 0 ? (
          <span className="nav-badge" title={item.key === "leads" ? ui.crm.tabs.needs : undefined}>
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </Link>
    );
  }

  return (
    <>
      <button
        type="button"
        className="btn-secondary mobile-nav-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label={ui.common.menu}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      <aside className={`sidebar${open ? " open" : ""}`}>
        <Link href="/" className="sidebar-brand" onClick={() => setOpen(false)}>
          <BrandMark id="sidebar" size={28} />
          {ui.product}
        </Link>
        {tenantName ? (
          <div className="workspace-card" aria-label={tenantName}>
            <span className="workspace-avatar" aria-hidden="true">
              {tenantInitials(tenantName)}
            </span>
            <span className="workspace-copy">
              <strong>{tenantName}</strong>
              <small>{ui.home.tenantLabel}</small>
            </span>
          </div>
        ) : null}
        <nav className="sidebar-nav">
          {GROUP_ORDER.map((group) => {
            const items = ownerItems.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div className="nav-group" key={group}>
                <div className="nav-group-label">{ui.navGroups[group]}</div>
                {items.map((item) => renderItem(item))}
              </div>
            );
          })}
          {staffItems.length > 0 ? (
            <div className="nav-staff-group">
              <div className="nav-group-label">{ui.common.staff}</div>
              {staffItems.map((item) => renderItem(item))}
            </div>
          ) : null}
        </nav>
        <div className="sidebar-bottom">
          {planUsage ? <PlanMeter ui={ui} usage={planUsage} /> : null}
          {showAccount ? (
            <AccountMenu accountLabel={ui.common.account} signOutLabel={ui.common.signOut} legalLabel={ui.legal.card.title} />
          ) : null}
          <div className="sidebar-footer">
            <span className="lang-toggle-label">{ui.langToggle.uiLanguage}</span>
            <form action="/api/ui/lang" method="post" className="lang-toggle">
              <button type="submit" name="lang" value="he" className={lang === "he" ? "active" : ""}>
                {ui.langToggle.he}
              </button>
              <button type="submit" name="lang" value="en" className={lang === "en" ? "active" : ""}>
                {ui.langToggle.en}
              </button>
            </form>

            <span className="lang-toggle-label">{ui.themeToggle.appearance}</span>
            <form action="/api/ui/theme" method="post" className="lang-toggle theme-toggle">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="submit"
                  name="theme"
                  value={option.id}
                  className={theme === option.id ? "active" : ""}
                  aria-pressed={theme === option.id}
                  aria-label={ui.themeToggle[option.key]}
                  title={ui.themeToggle[option.key]}
                >
                  {option.icon}
                </button>
              ))}
            </form>
          </div>
        </div>
      </aside>
    </>
  );
}
