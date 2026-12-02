"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { ChannelBadge } from "@/components/ChannelBadge";
import { MailboxContextPanel } from "@/components/mailbox/MailboxContextPanel";
import { initials, relTime } from "@/components/crm/format";
import { LeadChat } from "@/components/crm/LeadChat";
import { Icon } from "@/components/crm/Icon";
import { crmApi } from "@/components/crm/crm-client";
import type { MailboxThread } from "@/lib/crm/mailbox";
import type { LeadViewDTO } from "@/lib/crm/view";
import type { UiCopy, UiLang } from "@/lib/ui";

type Tab = "all" | "unread";

export function MailboxScreen({
  initialThreads,
  initialCounts,
  initialSelected,
  ui,
  lang,
  wonLabel,
}: {
  initialThreads: MailboxThread[];
  initialCounts: { all: number; unread: number };
  initialSelected: LeadViewDTO | null;
  ui: UiCopy;
  lang: UiLang;
  wonLabel: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const tab = (searchParams.get("tab") === "unread" ? "unread" : "all") as Tab;
  const qParam = searchParams.get("q") ?? "";
  const leadIdParam = searchParams.get("leadId");

  const [qInput, setQInput] = useState(qParam);
  const [threads, setThreads] = useState(initialThreads);
  const [counts, setCounts] = useState(initialCounts);
  const [selected, setSelected] = useState(initialSelected);
  const [chatLoading, setChatLoading] = useState(false);
  /** On the unread tab, keep the open thread in the list (and unread-looking) until another chat is opened. */
  const [pinnedUnreadId, setPinnedUnreadId] = useState<string | null>(null);
  const [pinnedUnreadRow, setPinnedUnreadRow] = useState<MailboxThread | null>(null);

  useEffect(() => {
    setCounts(initialCounts);
    setSelected(initialSelected);
  }, [initialCounts, initialSelected]);

  useEffect(() => {
    setThreads((prev) => {
      if (!pinnedUnreadId || initialThreads.some((t) => t.id === pinnedUnreadId)) return initialThreads;
      const keep = pinnedUnreadRow ?? prev.find((t) => t.id === pinnedUnreadId);
      if (!keep) return initialThreads;
      return [{ ...keep, unread: false }, ...initialThreads];
    });
    // pinnedUnreadRow is only a fallback snapshot when the server unread list drops the open thread
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialThreads, pinnedUnreadId]);

  // Leaving the unread tab drops the UI pin.
  useEffect(() => {
    if (tab === "unread") return;
    setPinnedUnreadId(null);
    setPinnedUnreadRow(null);
  }, [tab]);

  useEffect(() => {
    setQInput(qParam);
  }, [qParam]);

  // Debounce search into the URL.
  useEffect(() => {
    if (qInput === qParam) return;
    const t = setTimeout(() => {
      const next = new URLSearchParams(searchParams.toString());
      if (qInput.trim()) next.set("q", qInput.trim());
      else next.delete("q");
      startTransition(() => router.replace(`${pathname}?${next.toString()}`));
    }, 250);
    return () => clearTimeout(t);
  }, [qInput, qParam, pathname, router, searchParams]);

  const markThreadRead = useCallback(
    (id: string, pinForUnreadTab = false) => {
      let wasUnread = false;
      let row: MailboxThread | undefined;
      setThreads((prev) => {
        row = prev.find((t) => t.id === id);
        if (!row?.unread) return prev;
        wasUnread = true;
        return prev.map((t) => (t.id === id ? { ...t, unread: false } : t));
      });
      if (!wasUnread) return;
      if (pinForUnreadTab && row) {
        setPinnedUnreadId(id);
        setPinnedUnreadRow({ ...row, unread: false });
      }
      setCounts((c) => ({ ...c, unread: Math.max(0, c.unread - 1) }));
      setSelected((s) => (s?.id === id ? { ...s, unread: false } : s));
      void crmApi.setUnread(id, false).then(() => router.refresh());
    },
    [router],
  );

  const selectLead = useCallback(
    (id: string) => {
      // Leaving a pinned unread row removes it from the unread list.
      if (pinnedUnreadId && pinnedUnreadId !== id) {
        setPinnedUnreadId(null);
        setPinnedUnreadRow(null);
      }
      const wasUnread = threads.some((t) => t.id === id && t.unread);
      markThreadRead(id, tab === "unread" && wasUnread);
      const next = new URLSearchParams(searchParams.toString());
      next.set("leadId", id);
      startTransition(() => router.replace(`${pathname}?${next.toString()}`));
      setChatLoading(true);
      void crmApi
        .view(id, { scope: "lite" })
        .then((dto) => {
          setSelected({ ...dto, unread: false });
        })
        .finally(() => setChatLoading(false));
    },
    [markThreadRead, pathname, pinnedUnreadId, router, searchParams, tab, threads],
  );

  // Deep-link / refresh with a thread open: mark read and sync list weight.
  useEffect(() => {
    if (!initialSelected?.id) return;
    const id = initialSelected.id;
    if (initialSelected.unread) markThreadRead(id, tab === "unread");
    else {
      setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, unread: false } : t)));
      setSelected((s) => (s?.id === id ? { ...s, unread: false } : s));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- land once per server selection id
  }, [initialSelected?.id]);

  function setTab(nextTab: Tab) {
    const next = new URLSearchParams(searchParams.toString());
    if (nextTab === "unread") next.set("tab", "unread");
    else next.delete("tab");
    if (nextTab !== "unread") {
      setPinnedUnreadId(null);
      setPinnedUnreadRow(null);
    }
    startTransition(() => router.replace(`${pathname}?${next.toString()}`));
  }

  const refreshSelected = useCallback(() => {
    if (!selected) return;
    void crmApi.view(selected.id, { scope: "lite" }).then(setSelected);
    router.refresh();
  }, [selected, router]);

  const syncSelected = useCallback((dto: LeadViewDTO) => {
    setSelected((cur) => (cur?.id === dto.id ? dto : cur));
  }, []);

  const toggleRead = useCallback(
    (id: string, unread: boolean) => {
      let delta = 0;
      setThreads((prev) =>
        prev.map((t) => {
          if (t.id !== id || t.unread === unread) return t;
          delta = unread ? 1 : -1;
          return { ...t, unread };
        }),
      );
      if (delta === 0) {
        // Sticky unread row: explicit "mark read" clears the pin while staying on this chat.
        if (!unread && pinnedUnreadId === id) {
          setPinnedUnreadId(null);
          setPinnedUnreadRow(null);
        }
        return;
      }
      if (unread) {
        setPinnedUnreadId(null);
        setPinnedUnreadRow(null);
      } else if (tab === "unread" && selected?.id === id) {
        const row = threads.find((t) => t.id === id);
        if (row) {
          setPinnedUnreadId(id);
          setPinnedUnreadRow({ ...row, unread: false });
        }
      }
      setCounts((c) => ({ ...c, unread: Math.max(0, c.unread + delta) }));
      setSelected((s) => (s?.id === id ? { ...s, unread } : s));
      void crmApi.setUnread(id, unread).then(() => router.refresh());
    },
    [pinnedUnreadId, router, selected?.id, tab, threads],
  );

  const hasThread = Boolean(selected || leadIdParam);
  const waitingHuman = selected?.conversationStatus === "waiting_human";

  const list = useMemo(() => {
    if (tab !== "unread") return threads;
    const rows = threads.filter((t) => t.unread || t.id === pinnedUnreadId || t.id === selected?.id);
    if (pinnedUnreadRow && pinnedUnreadId && !rows.some((t) => t.id === pinnedUnreadId)) {
      return [pinnedUnreadRow, ...rows];
    }
    return rows;
  }, [threads, tab, selected?.id, pinnedUnreadId, pinnedUnreadRow]);

  const previewPrefix = (role: string | null) => {
    if (role === "human") return `${ui.mailbox.youWrote}: `;
    if (role === "agent") return `${ui.mailbox.agentWrote}: `;
    return "";
  };

  return (
    <div className={`mailbox-page${hasThread ? " is-thread" : " is-list"}`}>
      <header className="mailbox-heading">
        <div>
          <h1>{ui.page.inboxTitle}</h1>
          <p className="muted">{ui.page.inboxBlurb}</p>
        </div>
        <Link href="/leads" className="mailbox-to-leads">
          {ui.mailbox.toLeads}
        </Link>
      </header>

      <div className="mailbox-layout" aria-busy={pending || undefined}>
        <aside className="card mailbox-list-panel">
          <div className="mailbox-list-top">
            <div className="mailbox-tabs" role="tablist" aria-label={ui.page.inboxTitle}>
              <button
                type="button"
                role="tab"
                className="mailbox-tab"
                aria-selected={tab === "all"}
                onClick={() => setTab("all")}
              >
                {ui.mailbox.tabAll}
                <b>{counts.all}</b>
              </button>
              <button
                type="button"
                role="tab"
                className="mailbox-tab"
                aria-selected={tab === "unread"}
                onClick={() => setTab("unread")}
              >
                {ui.mailbox.tabUnread}
                <b>{counts.unread}</b>
              </button>
            </div>
            <label className="crm-search mailbox-search">
              <Icon name="search" />
              <input
                type="search"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder={ui.mailbox.search}
                aria-label={ui.mailbox.search}
                autoComplete="off"
              />
            </label>
          </div>

          <ul className="mailbox-thread-list">
            {list.map((t) => {
              const showUnread = t.unread || t.id === pinnedUnreadId;
              const readLabel = showUnread ? ui.inbox.markRead : ui.inbox.markUnread;
              return (
                <li
                  key={t.id}
                  className={`mailbox-thread-item${selected?.id === t.id ? " is-selected" : ""}${showUnread ? " is-unread" : ""}`}
                >
                  <button type="button" className="mailbox-thread" onClick={() => selectLead(t.id)}>
                    <span className={`mailbox-av tone-${t.channel === "whatsapp" ? "wa" : "ig"}`} aria-hidden="true">
                      {initials(t.name)}
                    </span>
                    <span className="mailbox-thread-copy">
                      <span className="mailbox-thread-title">
                        <strong>{t.name}</strong>
                        <time dateTime={t.at}>{relTime(t.at, lang)}</time>
                      </span>
                      <span className="mailbox-thread-preview">
                        {previewPrefix(t.lastRole)}
                        {t.preview || "—"}
                      </span>
                      <span className="mailbox-thread-meta">
                        <ChannelBadge lang={lang} channel={{ provider: t.channel, providerAccountId: "" }} />
                        {t.conversationStatus === "waiting_human" ? (
                          <span className="mailbox-pill warn">{ui.crm.tabs.needs}</span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="crm-ibtn mailbox-thread-read"
                    aria-label={readLabel}
                    title={readLabel}
                    onClick={() => toggleRead(t.id, !showUnread)}
                  >
                    <Icon name={showUnread ? "mailOpen" : "mail"} small />
                  </button>
                </li>
              );
            })}
          </ul>
          {list.length === 0 ? <p className="mailbox-empty muted">{ui.mailbox.emptyList}</p> : null}
        </aside>

        <section className="card mailbox-chat-panel">
          {selected ? (
            <>
              <div className="chat-header mailbox-chat-header">
                <div>
                  <button
                    type="button"
                    className="demo-back mailbox-back"
                    aria-label={ui.page.inboxTitle}
                    onClick={() => {
                      const next = new URLSearchParams(searchParams.toString());
                      next.delete("leadId");
                      startTransition(() => router.replace(`${pathname}?${next.toString()}`));
                      setPinnedUnreadId(null);
                      setPinnedUnreadRow(null);
                      setSelected(null);
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                      <path
                        d="M15 6l-6 6 6 6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <div className="chat-header-copy">
                    <h2>{selected.name}</h2>
                    <p className="muted">
                      <ChannelBadge
                        lang={lang}
                        channel={{ provider: selected.channel, providerAccountId: "" }}
                      />
                    </p>
                  </div>
                </div>
                <Link
                  href={`/leads/${selected.id}${selected.conversationId ? `?c=${selected.conversationId}` : ""}`}
                  className="btn-ghost"
                >
                  {ui.common.openLead}
                </Link>
              </div>

              {waitingHuman ? (
                <div className="mailbox-waiting">
                  <span>{ui.mailbox.waitingBanner}</span>
                  <Link
                    href={`/leads/${selected.id}${selected.conversationId ? `?c=${selected.conversationId}` : ""}`}
                    className="btn-secondary"
                  >
                    {ui.mailbox.waitingCta}
                  </Link>
                </div>
              ) : null}

              <div className="mailbox-chat-body">
                <LeadChat dto={selected} ui={ui} lang={lang} onSent={refreshSelected} chatLoading={chatLoading} />
              </div>
            </>
          ) : (
            <div className="mailbox-chat-empty muted">{ui.mailbox.emptyThread}</div>
          )}
        </section>

        <aside className="mailbox-context">
          {selected ? (
            <MailboxContextPanel
              dto={selected}
              ui={ui}
              lang={lang}
              wonLabel={wonLabel}
              onDtoChange={syncSelected}
            />
          ) : (
            <div className="card mailbox-context-empty muted">{ui.mailbox.emptyThread}</div>
          )}
        </aside>
      </div>
    </div>
  );
}
