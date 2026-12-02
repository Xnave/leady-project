"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { UiCopy, UiLang, UiTheme } from "@/lib/ui";

type NavKey = keyof UiCopy["nav"];

const THEME_OPTIONS: { id: UiTheme; key: "system" | "light" | "dark" | "warm"; icon: ReactNode }[] = [
  {
    id: "system",
    key: "system",
    icon: <ThemeIcon d="M3 5h18v11H3zM8 20h8M12 16v4" />,
  },
  {
    id: "light",
    key: "light",
    icon: (
      <ThemeIcon d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    ),
  },
  {
    id: "dark",
    key: "dark",
    icon: <ThemeIcon d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" />,
  },
  {
    id: "warm",
    key: "warm",
    icon: <ThemeIcon d="M17 8.5A5.5 5.5 0 0 0 8.8 6.1 4.5 4.5 0 0 0 6 14.5h10.5a3.5 3.5 0 0 0 .5-7z" />,
  },
];

function ThemeIcon({ d }: { d: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const PAGE_ROUTES: { prefix: string; key: NavKey; group: keyof UiCopy["navGroups"] }[] = [
  { prefix: "/inbox", key: "inbox", group: "workspace" },
  { prefix: "/leads", key: "leads", group: "workspace" },
  { prefix: "/clients", key: "clients", group: "workspace" },
  { prefix: "/settings/agent", key: "agent", group: "automation" },
  { prefix: "/campaigns", key: "campaigns", group: "automation" },
  { prefix: "/onboard", key: "setup", group: "manage" },
  { prefix: "/channels", key: "channels", group: "manage" },
  { prefix: "/settings/team", key: "team", group: "manage" },
  { prefix: "/settings/digest", key: "digest", group: "manage" },
  { prefix: "/settings/documents", key: "documents", group: "manage" },
  { prefix: "/demo", key: "chat", group: "automation" },
  { prefix: "/admin", key: "admin", group: "manage" },
];

function resolvePage(
  pathname: string,
  ui: UiCopy,
): { groupLabel: string; pageLabel: string } {
  if (pathname === "/" || pathname.startsWith("/legal")) {
    return {
      groupLabel: ui.navGroups.workspace,
      pageLabel: pathname.startsWith("/legal") ? ui.legal.card.title : ui.nav.home,
    };
  }
  const hit = PAGE_ROUTES.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
  if (!hit) return { groupLabel: ui.navGroups.workspace, pageLabel: ui.nav.home };
  return { groupLabel: ui.navGroups[hit.group], pageLabel: ui.nav[hit.key] };
}

export function TopBar({
  ui,
  lang,
  theme,
  tenantName,
  isActing = false,
}: {
  ui: UiCopy;
  lang: UiLang;
  theme: UiTheme;
  tenantName?: string | null;
  isActing?: boolean;
}) {
  const pathname = usePathname() || "/";
  const page = resolvePage(pathname, ui);

  return (
    <header className="topbar">
      <div className="topbar-start">
        <nav className="topbar-crumb" aria-label={page.groupLabel}>
          <span>{tenantName?.trim() || page.groupLabel}</span>
          <span className="topbar-crumb-sep" aria-hidden="true">
            /
          </span>
          <strong>{page.pageLabel}</strong>
        </nav>
      </div>

      <div className="topbar-actions">
        {isActing ? (
          <form action="/api/admin/impersonate" method="post">
            <button type="submit" className="btn-secondary topbar-disconnect" name="clear" value="1">
              {ui.stopActing}
            </button>
          </form>
        ) : null}

        <form action="/api/ui/lang" method="post" className="lang-toggle topbar-seg" aria-label={ui.langToggle.uiLanguage}>
          <button type="submit" name="lang" value="he" className={lang === "he" ? "active" : ""}>
            {ui.langToggle.he}
          </button>
          <button type="submit" name="lang" value="en" className={lang === "en" ? "active" : ""}>
            {ui.langToggle.en}
          </button>
        </form>

        <form
          action="/api/ui/theme"
          method="post"
          className="lang-toggle theme-toggle topbar-seg"
          aria-label={ui.themeToggle.appearance}
        >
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
    </header>
  );
}
