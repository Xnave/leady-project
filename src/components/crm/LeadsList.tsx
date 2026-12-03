"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Pagination } from "@/components/Pagination";
import type { CrmCounts, CrmTab, LeadRowDTO } from "@/lib/crm/view";
import { isQueueTab, type FollowUpReason, type PipelineStage } from "@/lib/crm/types";
import type { UiCopy } from "@/lib/ui";
import { BulkBar } from "./BulkBar";
import { Icon } from "./Icon";
import { LeadsGrid } from "./LeadsGrid";
import { LeadsHeader } from "./LeadsHeader";
import { LeadPeek } from "./LeadPeek";
import type { Clock } from "./format";
import { ListBar } from "./ListBar";
import { ListMenus, type OpenMenu } from "./ListMenus";
import type { ViewFilter } from "./rows";
import { ToastProvider } from "./Toasts";
import { markCrmClient } from "./crm-perf";
import { useLeadRows } from "./useLeadRows";
import { useLeadPeek } from "./useLeadPeek";
import { useListKeyboard } from "./useListKeyboard";
import { SubFilter } from "./SubFilter";
import type { RowMenu } from "./LeadRow";

type Props = {
  initialRows: LeadRowDTO[];
  counts: CrmCounts;
  total: number;
  tab: CrmTab;
  stage?: PipelineStage;
  reason?: FollowUpReason;
  channel?: string;
  q: string;
  page: number;
  pageSize: number;
  wonLabel: string;
  ui: UiCopy;
  lang: "he" | "en";
  /** The server's request time, so relative times hydrate identically. */
  nowIso: string;
  /** Owner/admin with the campaigns add-on: offer "send campaign" for the selection. */
  canSendCampaign?: boolean;
};

const SEARCH_DEBOUNCE_MS = 250;

export function LeadsList(props: Props) {
  return (
    <ToastProvider undoLabel={props.ui.crm.undo}>
      <LeadsListInner {...props} />
    </ToastProvider>
  );
}

function LeadsListInner({ initialRows, counts, total, tab, stage, reason, channel, q, page, pageSize, wonLabel, ui, lang, nowIso, canSendCampaign }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [navPending, startNav] = useTransition();
  const navStarted = useRef<number | null>(null);
  const navPath = useRef("");
  const wasNavPending = useRef(false);

  useEffect(() => {
    if (navPending) wasNavPending.current = true;
  }, [navPending]);

  // Soft nav finished when the transition settles and server rows arrive.
  useEffect(() => {
    if (navPending || !wasNavPending.current || navStarted.current == null) return;
    wasNavPending.current = false;
    markCrmClient("crm.client.nav", {
      ms: performance.now() - navStarted.current,
      path: navPath.current || pathname,
    });
    navStarted.current = null;
  }, [navPending, initialRows, pathname]);

  // View state mirrors the URL, but updates at once on click so the tabs never lag.
  const propView: ViewFilter = { tab, stage, reason, channel };
  const [view, setView] = useState<ViewFilter>(propView);
  const [qInput, setQInput] = useState(q);
  const searchRef = useRef<HTMLInputElement>(null);
  const [seen, setSeen] = useState({ tab, stage, reason, channel, q });
  if (seen.tab !== tab || seen.stage !== stage || seen.reason !== reason || seen.channel !== channel || seen.q !== q) {
    setSeen({ tab, stage, reason, channel, q });
    setView(propView);
    if (typeof document === "undefined" || document.activeElement !== searchRef.current) setQInput(q);
  }

  const { rows, leaving, setStage, setNextStep, markRead, setUnread, absorb } = useLeadRows({ initialRows, view, ui, lang, wonLabel });
  const [kb, setKb] = useState(0);
  const [kbNav, setKbNav] = useState(false);
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  // Server time first (matches the HTML), then the browser's clock and timezone after mount.
  const [clock, setClock] = useState<Clock>(() => ({ now: new Date(nowIso), local: false }));
  const qTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Row click, Enter and the message icon open the peek; with it open, the cursor follows its lead.
  const { peekId, cursor, gap, openLead, closePeek } = useLeadPeek({ rows, kb, setKb, markRead });
  const peekRow = peekId ? rows.find((r) => r.id === peekId) ?? null : null;

  // Client clock for relative times; ticks once a minute.
  useEffect(() => {
    const tick = () => setClock({ now: new Date(), local: true });
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const base = `${ui.product} · ${ui.page.leadsTitle}`;
    document.title = counts.needs ? `(${counts.needs}) ${base}` : base;
  }, [counts.needs, ui]);

  // Latest view for the search debounce, which fires after later renders.
  const viewRef = useRef(view);
  viewRef.current = view;

  const navigate = useCallback(
    (next: ViewFilter & { q: string }) => {
      // Any navigation carries the current search text, so a pending debounce is now redundant.
      clearTimeout(qTimer.current);
      // Read the URL at call time: a debounced call must not reuse params from when it was queued.
      const params = new URLSearchParams(window.location.search);
      const set = (k: string, v?: string) => (v ? params.set(k, v) : params.delete(k));
      set("tab", next.tab);
      set("stage", next.stage);
      set("reason", next.reason);
      set("ch", next.channel);
      set("q", next.q.trim());
      params.delete("page");
      viewRef.current = { tab: next.tab, stage: next.stage, reason: next.reason, channel: next.channel };
      setView(viewRef.current);
      setKb(0);
      setSel(new Set());
      navStarted.current = performance.now();
      const path = `${pathname}?${params.toString()}`;
      navPath.current = path;
      startNav(() => router.replace(path, { scroll: false }));
    },
    [pathname, router],
  );

  const onQ = (value: string) => {
    setQInput(value);
    clearTimeout(qTimer.current);
    qTimer.current = setTimeout(() => navigate({ ...viewRef.current, q: value }), SEARCH_DEBOUNCE_MS);
  };
  useEffect(() => () => clearTimeout(qTimer.current), []);


  const onCheck = useCallback((id: string, on: boolean) => {
    setSel((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const onMenu = useCallback((kind: RowMenu, id: string, anchor: HTMLElement) => {
    setMenu({ kind, ids: [id], anchor });
  }, []);

  const rowEl = (i: number) => (rows[i] ? document.querySelector<HTMLElement>(`[data-row="${rows[i].id}"]`) : null);

  useListKeyboard({
    count: rows.length,
    kb: cursor,
    menuOpen: menu !== null,
    peekOpen: peekId !== null,
    gap,
    moveTo: (i) => {
      setKbNav(true);
      setKb(i);
      rowEl(i)?.scrollIntoView({ block: "nearest" });
      if (peekId && rows[i]) openLead(rows[i].id);
    },
    open: (i) => rows[i] && openLead(rows[i].id),
    menu: (kind, i) => {
      const el = rowEl(i);
      const anchor = el?.querySelector<HTMLElement>("[data-stage-btn]");
      if (el && anchor) setMenu({ kind, ids: [rows[i].id], anchor, returnFocus: el });
    },
    toggleRead: (i) => rows[i] && setUnread([rows[i].id], !rows[i].unread),
    escape: () => {
      if (sel.size) setSel(new Set());
      else (document.activeElement as HTMLElement | null)?.blur();
    },
    focusSearch: () => searchRef.current?.focus(),
  });

  const selected = rows.filter((r) => sel.has(r.id));
  const extraParams: Record<string, string> = Object.fromEntries(
    [
      ["tab", view.tab],
      ["stage", view.stage],
      ["reason", view.reason],
      ["ch", view.channel],
      ["q", q],
      ["demo", searchParams.get("demo") ?? undefined],
    ].filter((e): e is [string, string] => Boolean(e[1])),
  );

  return (
    <div className="crm-page">
      <LeadsHeader ui={ui} />
      <ListBar
        tab={view.tab}
        counts={counts}
        ui={ui}
        onTab={(t) => navigate({ tab: t, channel: view.channel, q: qInput })}
      />
      <SubFilter
        tab={view.tab}
        stage={view.stage}
        reason={view.reason}
        channel={view.channel}
        counts={counts}
        ui={ui}
        wonLabel={wonLabel}
        onStage={(st) => navigate({ ...view, stage: st, reason: undefined, q: qInput })}
        onReason={(r) => navigate({ ...view, reason: r, stage: undefined, q: qInput })}
        onChannel={(c) => navigate({ ...view, channel: c, q: qInput })}
      />
      <div className="crm-list-search">
        <label className="crm-search">
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            value={qInput}
            onChange={(e) => onQ(e.target.value)}
            placeholder={ui.crm.search}
            aria-label={ui.crm.search}
            aria-keyshortcuts="/"
            enterKeyHint="search"
            autoComplete="off"
          />
          <kbd className="crm-kbd" aria-hidden="true">
            /
          </kbd>
        </label>
      </div>
      <LeadsGrid
        rows={rows}
        tab={view.tab}
        busy={navPending}
        kbNav={kbNav}
        cursor={cursor}
        sel={sel}
        leaving={leaving}
        ui={ui}
        lang={lang}
        wonLabel={wonLabel}
        clock={clock}
        onPointer={() => setKbNav(false)}
        onOpen={openLead}
        onCheck={onCheck}
        onMenu={onMenu}
        onToggleRead={(id, unread) => setUnread([id], unread)}
      />
      <p className="crm-keys">{ui.crm.keysHint}</p>
      {!isQueueTab(view.tab) && total > 0 ? (
        <Pagination page={page} pageSize={pageSize} total={total} basePath="/leads" ui={ui} extraParams={extraParams} />
      ) : null}
      {selected.length ? (
        <BulkBar
          count={selected.length}
          ui={ui}
          onStage={(anchor) => setMenu({ kind: "stage", ids: selected.map((r) => r.id), anchor })}
          onRead={() => {
            markRead(selected.map((r) => r.id));
            setSel(new Set());
          }}
          onUnread={() => {
            setUnread(selected.map((r) => r.id), true);
            setSel(new Set());
          }}
          onClear={() => setSel(new Set())}
          onCampaign={
            canSendCampaign
              ? () => router.push(`/campaigns/new?leads=${selected.map((r) => encodeURIComponent(r.id)).join(",")}`)
              : undefined
          }
        />
      ) : null}
      <ListMenus
        menu={menu}
        rows={rows}
        ui={ui}
        wonLabel={wonLabel}
        onClose={() => setMenu(null)}
        onStage={(ids, s, reason) => {
          setStage(ids, s, reason);
          if (ids.length > 1) setSel(new Set());
        }}
        onNext={setNextStep}
        onToggleRead={(id, unread) => setUnread([id], unread)}
        onOpen={openLead}
        onSubmenu={(kind, m) => setMenu({ ...m, kind })}
      />
      <LeadPeek leadId={peekId} peekRow={peekRow} onClose={closePeek} onChanged={absorb} ui={ui} lang={lang} wonLabel={wonLabel} />
    </div>
  );
}
