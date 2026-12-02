"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { ChannelBadge } from "@/components/ChannelBadge";
import { LeadProfilePanel } from "@/components/LeadProfilePanel";
import { initials, relTime } from "@/components/crm/format";
import { LeadChat } from "@/components/crm/LeadChat";
import { Icon } from "@/components/crm/Icon";
import { crmApi } from "@/components/crm/crm-client";
import type { MailboxThread } from "@/lib/crm/mailbox";
import type { LeadViewDTO } from "@/lib/crm/view";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

type Tab = "all" | "unread";

export function MailboxScreen({
  initialThreads,
  initialCounts,
  initialSelected,
  ui,
  lang,
}: {
  initialThreads: MailboxThread[];
  initialCounts: { all: number; unread: number };
  initialSelected: LeadViewDTO | null;
  ui: UiCopy;
  lang: UiLang;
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

  useEffect(() => {
    setThreads(initialThreads);
    setCounts(initialCounts);
    setSelected(initialSelected);
  }, [initialThreads, initialCounts, initialSelected]);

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

  const selectLead = useCallback(
    (id: string) => {
      const next = new URLSearchParams(searchParams.toString());
      next.set("leadId", id);
      startTransition(() => router.replace(`${pathname}?${next.toString()}`));
      setChatLoading(true);
      void crmApi
        .view(id, { scope: "lite" })
        .then((dto) => {
          if (dto.unread) {
            void crmApi.setUnread(id, false);
            setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, unread: false } : t)));
            setCounts((c) => ({ ...c, unread: Math.max(0, c.unread - 1) }));
          }
          setSelected({ ...dto, unread: false });
        })
        .finally(() => setChatLoading(false));
    },
    [pathname, router, searchParams],
  );

  // Mark read once when the page lands with an unread selection from the server.
  useEffect(() => {
    if (!initialSelected?.unread) return;
    void crmApi.setUnread(initialSelected.id, false);
    setThreads((prev) => prev.map((t) => (t.id === initialSelected.id ? { ...t, unread: false } : t)));
    setCounts((c) => ({ ...c, unread: Math.max(0, c.unread - 1) }));
    setSelected((s) => (s?.id === initialSelected.id ? { ...s, unread: false } : s));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- land once per server selection id
  }, [initialSelected?.id]);

  function setTab(nextTab: Tab) {
    const next = new URLSearchParams(searchParams.toString());
    if (nextTab === "unread") next.set("tab", "unread");
    else next.delete("tab");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`));
  }

  const refreshSelected = useCallback(() => {
    if (!selected) return;
    void crmApi.view(selected.id, { scope: "lite" }).then(setSelected);
    router.refresh();
  }, [selected, router]);

  const hasThread = Boolean(selected || leadIdParam);
  const waitingHuman = selected?.conversationStatus === "waiting_human";

  const list = useMemo(() => {
    if (tab === "unread") return threads.filter((t) => t.unread || t.id === selected?.id);
    return threads;
  }, [threads, tab, selected?.id]);

  const previewPrefix = (role: string | null) => {
    if (role === "human") return `${ui.mailbox.youWrote}: `;
    if (role === "agent") return `${ui.mailbox.agentWrote}: `;
    return "";
  };

  return (
    <div className={`mailbox-page${hasThread ? " is-thread" : " is-list"}`}>
      <header className="mailbox-heading">
        <div>
          <p className="mailbox-eyebrow">{fillUi(ui.mailbox.eyebrow, { n: counts.all })}</p>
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
            {list.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className={`mailbox-thread${selected?.id === t.id ? " is-selected" : ""}${t.unread ? " is-unread" : ""}`}
                  onClick={() => selectLead(t.id)}
                >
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
                  {t.unread ? <span className="mailbox-unread" aria-label={ui.mailbox.tabUnread} /> : null}
                </button>
              </li>
            ))}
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

              <LeadChat dto={selected} ui={ui} lang={lang} onSent={refreshSelected} chatLoading={chatLoading} />
            </>
          ) : (
            <div className="mailbox-chat-empty muted">{ui.mailbox.emptyThread}</div>
          )}
        </section>

        <aside className="mailbox-context">
          {selected ? (
            <>
              <div className="card mailbox-next">
                <h3>{ui.mailbox.nextStep}</h3>
                <p>{selected.nextStepText?.trim() || ui.mailbox.noNextStep}</p>
              </div>
              <LeadProfilePanel
                lang={lang}
                ui={ui}
                leadId={selected.id}
                name={selected.name}
                phone={selected.phone || undefined}
                email={selected.email || undefined}
                stage={selected.stage}
                convoStatus={selected.conversationStatus ?? undefined}
                channel={{ provider: selected.channel, providerAccountId: "" }}
                waitingHuman={waitingHuman}
                whatsappUrl={selected.waUrl || undefined}
                instagramUrl={selected.igUrl || undefined}
                conversationId={selected.conversationId ?? undefined}
                showOpenFullLead
              />
            </>
          ) : (
            <div className="card mailbox-context-empty muted">{ui.mailbox.emptyThread}</div>
          )}
        </aside>
      </div>
    </div>
  );
}
