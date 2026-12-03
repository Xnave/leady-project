"use client";

import { useEffect, useRef } from "react";
import type { CrmCounts, CrmTab } from "@/lib/crm/view";
import type { UiCopy } from "@/lib/ui";

/** Primary queue (RTL: right). */
const MAIN_TABS: CrmTab[] = ["all", "active", "needs"];
/** Secondary / parked (RTL: far left, with a gap). */
const ASIDE_TABS: CrmTab[] = ["cold", "won", "closed"];

function TabButton({
  t,
  selected,
  count,
  label,
  onTab,
}: {
  t: CrmTab;
  selected: boolean;
  count: number;
  label: string;
  onTab: (t: CrmTab) => void;
}) {
  const tone = t === "needs" || t === "cold" || t === "closed" || t === "won" ? t : undefined;
  return (
    <button
      type="button"
      role="tab"
      className={tone ? `crm-tab ${tone}` : "crm-tab"}
      aria-selected={selected}
      aria-controls="crm-leads-grid"
      onClick={() => onTab(t)}
    >
      {label}
      {count ? <span className="crm-tab-count">{count}</span> : null}
    </button>
  );
}

/** Primary status tabs with counts. */
export function ListBar({
  tab,
  counts,
  ui,
  onTab,
}: {
  tab: CrmTab;
  counts: CrmCounts;
  ui: UiCopy;
  onTab: (t: CrmTab) => void;
}) {
  const tabsRef = useRef<HTMLDivElement>(null);
  // On a phone the tabs are a swipe row: keep the selected one in view (e.g. "All" from a link).
  useEffect(() => {
    const row = tabsRef.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const selected = row.parentElement?.querySelector<HTMLElement>('.crm-tabs [aria-selected="true"]');
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  return (
    <div className="crm-bar" ref={tabsRef}>
      <div className="crm-tabs crm-tabs-main" role="tablist" aria-label={ui.page.leadsTitle}>
        {MAIN_TABS.map((t) => (
          <TabButton key={t} t={t} selected={tab === t} count={counts[t]} label={ui.crm.tabs[t]} onTab={onTab} />
        ))}
      </div>
      <div className="crm-tabs crm-tabs-aside" role="tablist" aria-label={ui.crm.tabs.closed}>
        {ASIDE_TABS.map((t) => (
          <TabButton key={t} t={t} selected={tab === t} count={counts[t]} label={ui.crm.tabs[t]} onTab={onTab} />
        ))}
      </div>
    </div>
  );
}
